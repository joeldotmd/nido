import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { createId } from "../utils/id.js";
import { fileErrorCode, NO_HARD_LINKS } from "./file-errors.js";
import type { FileSystem } from "./filesystem.js";
import { nidoTempName } from "./nest-exclusions.js";
import {
  currentProcessIdentity,
  isProcessAlive,
  isProcessRunning,
  type ProcessIdentity,
} from "./process-liveness.js";
import { readRecordText } from "./regular-file.js";

/**
 * `startedAt` records when the caller began trying to take the lock. Only `processStartedAt`
 * distinguishes the holder from a later process with the same ID. Older locks omit it.
 */
export const ProcessLockSchema = z.object({
  token: z.string().min(1),
  pid: z.number().int().positive(),
  startedAt: z.string().datetime({ offset: true }),
  processStartedAt: z.string().optional(),
});

export function lockHolder(lock: z.infer<typeof ProcessLockSchema>): ProcessIdentity {
  return { pid: lock.pid, startedAt: lock.processStartedAt ?? null };
}

export type ProcessLockFileSystem = Pick<FileSystem, "stat" | "readText" | "remove"> &
  Required<Pick<FileSystem, "writeTextExclusive">> &
  Pick<Partial<FileSystem>, "linkExclusive" | "describe" | "readRegularText" | "syncFile">;

export type ProcessLockOptions = {
  fs: ProcessLockFileSystem;
  /** Return "busy" to wait and run this check again before trying to create the lock. */
  beforeTry?: () => Promise<"ready" | "busy">;
  /** Without a timeout or abort signal, the caller can wait indefinitely. */
  timeoutMs?: number;
  signal?: AbortSignal;
  platform?: NodeJS.Platform;
  /**
   * By default, we allow time for a writer to finish, then take over an unreadable lock.
   * Use "held" if another account or computer might own it. We can't tell whether it's still in use.
   * With "held", we sync the lock before linking it into place. Without hard links, a power cut
   * between creation and sync can leave an empty lock that blocks all future attempts.
   */
  unreadable?: "broken" | "held";
  /** Permission bits for the lock file. Without them, the folder may let other accounts write it. */
  mode?: number;
  /** Written into the lock for its readers, next to what identifies the holder. */
  details?: Record<string, unknown>;
  /**
   * Gets the content of a lock that's in the way. Return true if it belongs to another computer:
   * we can't check its process here, so the lock counts as held.
   */
  isElsewhere?: (lock: unknown) => boolean;
};

/**
 * Without hard links, a writer may still be filling in the lock file. Treat an unreadable file as
 * held for this long after its last change.
 */
const LOCK_WRITE_MS = 2000;

const LOCK_POLL_MS = 25;

const FIRST_REMOVE_RETRY_MS = 50;
const REMOVE_RETRY_MS = 1000;

// Each start time lookup runs `ps` on macOS. Skip short waits and limit repeated lookups.
const FIRST_START_CHECK_MS = 100;
const START_CHECK_MS = 1000;

// Windows can report these errors while a file is open or a deletion is pending.
// Limit retries so callers still learn about persistent permission errors.
const IN_USE_CODES: ReadonlySet<string | undefined> = new Set(["EPERM", "EACCES", "EBUSY"]);
const IN_USE_GRACE_MS = 1000;

function isInUse(error: unknown, platform: NodeJS.Platform): boolean {
  return platform === "win32" && IN_USE_CODES.has(fileErrorCode(error));
}

/** Retry briefly on Windows while the file is in use. */
export async function retryWhileInUse<Result>(
  action: () => Promise<Result>,
  platform: NodeJS.Platform = process.platform,
): Promise<Result> {
  const started = Date.now();
  while (true) {
    try {
      return await action();
    } catch (error) {
      if (!isInUse(error, platform) || Date.now() - started > IN_USE_GRACE_MS) throw error;
      await sleep(LOCK_POLL_MS);
    }
  }
}

/** What a lock file holds: its holder, nothing readable, or no file. */
type LockRead =
  | { kind: "gone" }
  | { kind: "holder"; token: string; process: ProcessIdentity; content: unknown }
  | { kind: "unreadable"; young: boolean };

function isAlreadyExists(error: unknown): boolean {
  return fileErrorCode(error) === "EEXIST";
}

/**
 * `seen` keeps when this caller first found the lock unreadable, for a file system that gives no
 * change time. Anything but a regular file is never being written.
 */
async function readLock(
  fs: ProcessLockFileSystem,
  path: string,
  seen: { at: number | null },
): Promise<LockRead> {
  const entry = await fs.stat(path);
  if (!entry) return { kind: "gone" };
  if (entry.kind !== "file") return { kind: "unreadable", young: false };
  try {
    const content: unknown = JSON.parse((await readRecordText(fs, path)) ?? "");
    const lock = ProcessLockSchema.parse(content);
    seen.at = null;
    return { kind: "holder", token: lock.token, process: lockHolder(lock), content };
  } catch {
    seen.at ??= Date.now();
    const changed = (await fs.describe?.(path))?.mtimeMs ?? seen.at;
    return { kind: "unreadable", young: Date.now() - changed <= LOCK_WRITE_MS };
  }
}

/** Check the PID on each poll. Check the start time less often to detect PID reuse. */
export function holderWatch(holder: ProcessIdentity): () => Promise<boolean> {
  let askAt = Date.now() + FIRST_START_CHECK_MS;
  let stopped = false;
  return async () => {
    if (stopped || !isProcessAlive(holder.pid)) return false;
    if (Date.now() >= askAt) {
      stopped = !(await isProcessRunning(holder));
      askAt = Date.now() + START_CHECK_MS;
    }
    return !stopped;
  };
}

// Track each lock by token so a new holder gets its own start time check.
function lockWatch(
  unreadable: "broken" | "held",
  isElsewhere: ProcessLockOptions["isElsewhere"],
): (found: LockRead) => Promise<boolean> {
  let last: { token: string; running: () => Promise<boolean> } | undefined;
  return async (found) => {
    if (found.kind === "gone") return false;
    if (found.kind === "unreadable") return unreadable === "held" || found.young;
    if (isElsewhere?.(found.content)) return true;
    if (last?.token !== found.token) {
      last = { token: found.token, running: holderWatch(found.process) };
    }
    return last.running();
  };
}

/**
 * Write the holder's details to a temporary file and link it into place so readers see the whole
 * record at once. If hard links are unavailable, create the lock exclusively and write it in
 * place. Return false if the path is already taken.
 */
export async function placeLock(
  fs: Pick<ProcessLockFileSystem, "writeTextExclusive" | "linkExclusive" | "syncFile" | "remove">,
  path: string,
  text: string,
  platform: NodeJS.Platform,
  mode: number | undefined,
  sync: boolean,
  temp = nidoTempName(path, createId()),
): Promise<boolean> {
  const write = async (target: string) => {
    await fs.writeTextExclusive(target, text, mode);
    if (!sync) return;
    try {
      await fs.syncFile?.(target);
    } catch (error) {
      await fs.remove(target).catch(() => undefined);
      throw error;
    }
  };
  const inPlace = async () => {
    try {
      await write(path);
      return true;
    } catch (error) {
      if (isAlreadyExists(error)) return false;
      // Clean up partial writes. An in-use file may belong to another caller.
      if (!isInUse(error, platform)) await fs.remove(path).catch(() => undefined);
      throw error;
    }
  };
  if (!fs.linkExclusive) return inPlace();
  try {
    await write(temp);
    await fs.linkExclusive(temp, path);
    return true;
  } catch (error) {
    if (isAlreadyExists(error)) return false;
    if (!NO_HARD_LINKS.has(fileErrorCode(error))) throw error;
    // Without `await`, a rejected write can go unhandled while `finally` removes the temp file.
    return await inPlace();
  } finally {
    await fs.remove(temp).catch(() => undefined);
  }
}

/**
 * Other processes can mistake a leftover lock or ticket for work still in progress.
 * Wait for the first attempt, then retry failures in the background without keeping the process alive.
 */
export async function removeOrKeepTrying(remove: () => Promise<void>): Promise<void> {
  try {
    await remove();
  } catch {
    void (async () => {
      for (let wait = FIRST_REMOVE_RETRY_MS; ; wait = Math.min(wait * 2, REMOVE_RETRY_MS)) {
        await sleep(wait, undefined, { ref: false });
        try {
          return await remove();
        } catch {
          // A persistent error must not stop retries or delay the caller.
        }
      }
    })();
  }
}

/** Check the token before each removal so a late retry leaves a new holder's lock alone. */
async function removeOwnLock(
  fs: ProcessLockFileSystem,
  path: string,
  token: string,
  platform: NodeJS.Platform,
): Promise<void> {
  await removeOrKeepTrying(() =>
    retryWhileInUse(async () => {
      const text = await readRecordText(fs, path);
      if (text !== null && lockToken(text) === token) await fs.remove(path);
    }, platform),
  );
}

/** Leave an invalid lock in place because we can't verify who owns it. */
function lockToken(text: string): string | null {
  try {
    return ProcessLockSchema.parse(JSON.parse(text)).token;
  } catch {
    return null;
  }
}

/**
 * Hold `<path>.takeover` while checking the stale lock again and removing it. Otherwise a second
 * caller could remove the first caller's new lock. Clear an abandoned takeover file for the next
 * attempt. Return true only if we removed the lock itself.
 */
async function takeOver(
  fs: ProcessLockFileSystem,
  path: string,
  stillStale: (now: LockRead) => boolean,
  token: string,
  payload: string,
  guardBlocks: (found: LockRead) => Promise<boolean>,
  platform: NodeJS.Platform,
  mode: number | undefined,
  sync: boolean,
): Promise<boolean> {
  const guard = `${path}.takeover`;
  if (!(await placeLock(fs, guard, payload, platform, mode, sync))) {
    const held = await readLock(fs, guard, { at: null });
    if (held.kind !== "gone" && !(await guardBlocks(held))) {
      await fs.remove(guard).catch(() => undefined);
    }
    return false;
  }
  try {
    if (!stillStale(await readLock(fs, path, { at: null }))) return false;
    await fs.remove(path);
    return true;
  } finally {
    await removeOwnLock(fs, guard, token, platform);
  }
}

/**
 * Reclaim the lock if its holder has exited. Return a release function on success or null
 * on timeout. If the caller aborts while waiting, throw the signal's reason on the next attempt.
 */
export async function takeProcessLock(
  path: string,
  {
    fs,
    beforeTry,
    timeoutMs = Infinity,
    signal,
    platform = process.platform,
    unreadable = "broken",
    mode,
    details,
    isElsewhere,
  }: ProcessLockOptions,
): Promise<(() => Promise<void>) | null> {
  const token = createId();
  const started = Date.now();
  const self = await currentProcessIdentity();
  const payload = `${JSON.stringify({
    ...details,
    token,
    pid: self.pid,
    startedAt: new Date().toISOString(),
    processStartedAt: self.startedAt ?? undefined,
  })}\n`;
  const sync = unreadable === "held";
  const lockBlocks = lockWatch(unreadable, isElsewhere);
  const guardBlocks = lockWatch(unreadable, isElsewhere);
  const seen: { at: number | null } = { at: null };
  let inUseSince: number | null = null;

  const tryLock = async (): Promise<"taken" | "again" | "wait"> => {
    if (await placeLock(fs, path, payload, platform, mode, sync)) return "taken";
    const found = await readLock(fs, path, seen);
    if (found.kind === "gone") return "again";
    if (await lockBlocks(found)) return "wait";
    // A holder that stopped, or a lock no one is writing that can't be read.
    const stillStale = (now: LockRead) =>
      found.kind === "holder"
        ? now.kind === "holder" && now.token === found.token
        : now.kind === "unreadable" && !now.young;
    const removed = await takeOver(
      fs,
      path,
      stillStale,
      token,
      payload,
      guardBlocks,
      platform,
      mode,
      sync,
    );
    return removed ? "again" : "wait";
  };

  while (Date.now() - started <= timeoutMs) {
    signal?.throwIfAborted();
    if ((await beforeTry?.()) === "busy") {
      await sleep(LOCK_POLL_MS);
      continue;
    }
    let outcome: Awaited<ReturnType<typeof tryLock>>;
    try {
      outcome = await tryLock();
      inUseSince = null;
    } catch (error) {
      if (!isInUse(error, platform)) throw error;
      inUseSince ??= Date.now();
      if (Date.now() - inUseSince > IN_USE_GRACE_MS) throw error;
      outcome = "wait";
    }
    if (outcome === "taken") return () => removeOwnLock(fs, path, token, platform);
    if (outcome === "wait") await sleep(LOCK_POLL_MS);
  }
  return null;
}
