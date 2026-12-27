import { z } from "zod";
import { createId } from "../utils/id.js";
import { fileErrorCode, NO_HARD_LINKS } from "./file-errors.js";
import type { FileSystem } from "./filesystem.js";
import { nidoTempName } from "./nest-exclusions.js";
import { isProcessAlive } from "./process-liveness.js";
import { readRecordText } from "./regular-file.js";

/** What a lock file holds. `startedAt` is when the lock was taken. */
export const ProcessLockSchema = z.object({
  token: z.string().min(1),
  pid: z.number().int().positive(),
  startedAt: z.string().datetime({ offset: true }),
});

export type ProcessLockFileSystem = Pick<FileSystem, "stat" | "readText" | "remove"> &
  Required<Pick<FileSystem, "writeTextExclusive">> &
  Pick<Partial<FileSystem>, "linkExclusive" | "describe" | "readRegularText">;

export type ProcessLockOptions = {
  fs: ProcessLockFileSystem;
  /** Return "busy" to wait and run this check again before trying to create the lock. */
  beforeTry?: () => Promise<"ready" | "busy">;
  /** Without a timeout or abort signal, the caller can wait indefinitely. */
  timeoutMs?: number;
  signal?: AbortSignal;
};

/**
 * Without hard links, a writer may still be filling in the lock file. Treat an unreadable file as
 * held for this long after its last change.
 */
const LOCK_WRITE_MS = 2000;

const LOCK_POLL_MS = 25;

/** What a lock file holds: its holder, nothing readable, or no file. */
type LockRead =
  | { kind: "gone" }
  | { kind: "holder"; token: string; pid: number }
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
    const { token, pid } = ProcessLockSchema.parse(
      JSON.parse((await readRecordText(fs, path)) ?? ""),
    );
    seen.at = null;
    return { kind: "holder", token, pid };
  } catch {
    seen.at ??= Date.now();
    const changed = (await fs.describe?.(path))?.mtimeMs ?? seen.at;
    return { kind: "unreadable", young: Date.now() - changed <= LOCK_WRITE_MS };
  }
}

/**
 * Write the holder's details to a temporary file and link it into place so readers see the whole
 * record at once. If hard links are unavailable, create the lock exclusively and write it in
 * place. Return false if the path is already taken.
 */
async function placeLock(fs: ProcessLockFileSystem, path: string, text: string): Promise<boolean> {
  const inPlace = async () => {
    try {
      await fs.writeTextExclusive(path, text);
      return true;
    } catch (error) {
      if (isAlreadyExists(error)) return false;
      // A lock left half written would hold until it's old.
      await fs.remove(path).catch(() => undefined);
      throw error;
    }
  };
  if (!fs.linkExclusive) return inPlace();
  const temp = nidoTempName(path, createId());
  try {
    await fs.writeTextExclusive(temp, text);
    await fs.linkExclusive(temp, path);
    return true;
  } catch (error) {
    if (isAlreadyExists(error)) return false;
    if (!NO_HARD_LINKS.has(fileErrorCode(error))) throw error;
    return inPlace();
  } finally {
    await fs.remove(temp).catch(() => undefined);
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
): Promise<boolean> {
  const guard = `${path}.takeover`;
  if (!(await placeLock(fs, guard, payload))) {
    const held = await readLock(fs, guard, { at: null });
    const stopped =
      held.kind === "holder"
        ? !isProcessAlive(held.pid)
        : held.kind === "unreadable" && !held.young;
    if (stopped) await fs.remove(guard).catch(() => undefined);
    return false;
  }
  try {
    if (!stillStale(await readLock(fs, path, { at: null }))) return false;
    await fs.remove(path);
    return true;
  } finally {
    const held = await readLock(fs, guard, { at: null });
    if (held.kind === "holder" && held.token === token)
      await fs.remove(guard).catch(() => undefined);
  }
}

/**
 * Reclaim the lock if its holder has exited. Return a release function on success or null
 * on timeout. If the caller aborts while waiting, throw the signal's reason on the next attempt.
 */
export async function takeProcessLock(
  path: string,
  { fs, beforeTry, timeoutMs = Infinity, signal }: ProcessLockOptions,
): Promise<(() => Promise<void>) | null> {
  const token = createId();
  const started = Date.now();
  const payload = `${JSON.stringify({ token, pid: process.pid, startedAt: new Date().toISOString() })}\n`;
  const seen: { at: number | null } = { at: null };
  const wait = () => new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));

  while (Date.now() - started <= timeoutMs) {
    signal?.throwIfAborted();
    if ((await beforeTry?.()) === "busy") {
      await wait();
      continue;
    }
    if (await placeLock(fs, path, payload)) {
      return async () => {
        try {
          const text = await readRecordText(fs, path);
          if (text === null) return;
          const current = ProcessLockSchema.parse(JSON.parse(text));
          if (current.token === token) await fs.remove(path);
        } catch {
          // Missing/replaced lock is not ours to remove.
        }
      };
    }
    const found = await readLock(fs, path, seen);
    if (found.kind === "gone") continue;
    const held =
      found.kind === "holder"
        ? isProcessAlive(found.pid)
        : found.kind === "unreadable" && found.young;
    if (held) {
      await wait();
      continue;
    }
    // A holder that stopped, or a lock no one is writing that can't be read.
    const stillStale = (now: LockRead) =>
      found.kind === "holder"
        ? now.kind === "holder" && now.token === found.token
        : now.kind === "unreadable" && !now.young;
    if (!(await takeOver(fs, path, stillStale, token, payload))) await wait();
  }
  return null;
}
