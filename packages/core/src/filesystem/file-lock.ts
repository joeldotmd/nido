// A short lock for one file, so two processes swapping it at once can't both check it unchanged
// and then each rename over it, losing the first one's write. Taken just before the check and let
// go after the rename. A lock left by a process that stopped is taken over, as the Trash's claim
// lock is (`trash-state.ts`): it holds the process's ID and start time, since an ID can be reused.

import { createHash } from "node:crypto";
import { basename } from "node:path";
import { fileErrorCode } from "./file-errors.js";
import type { FileSystem } from "./filesystem.js";
import { nidoTempName } from "./nest-exclusions.js";
import {
  currentProcessIdentity,
  isProcessRunning,
  type ProcessIdentity,
} from "./process-liveness.js";
import { placeLock } from "./process-lock.js";
import { createId } from "../utils/id.js";

export type FileLockSystem = Pick<FileSystem, "remove"> &
  Required<Pick<FileSystem, "describe" | "writeTextExclusive">> &
  Pick<FileSystem, "readBytes" | "linkExclusive">;

/**
 * The lock for the file at `path`: beside it, named as Nido's temp files are so listings, the
 * catalog and the watcher pass it by, and with an ID from the file's name, so every writer finds
 * the same one however it spells the folder.
 */
export function fileLockPath(path: string): string {
  return lockFileBeside(path, "nido-lock");
}

/**
 * The file a writer makes before it removes a lock left behind at `path`'s lock, so only one does:
 * a second one could otherwise remove the lock the first has just taken.
 */
export function fileLockTakeoverPath(path: string): string {
  return lockFileBeside(path, "nido-lock-takeover");
}

function lockFileBeside(path: string, use: string): string {
  // One lock for names a file system may take as one file: another letter case, another Unicode
  // form. Lower case only: a disk that folds `ß` to `ss` or `ﬁ` to `fi` gets two locks for one file.
  const name = basename(path).normalize("NFC").toLowerCase();
  const hex = createHash("sha256").update(`${use}\0${name}`).digest("hex");
  const parts = [
    [0, 8],
    [8, 12],
    [12, 16],
    [16, 20],
    [20, 32],
  ].map(([from, to]) => hex.slice(from, to));
  return nidoTempName(path, parts.join("-"));
}

/**
 * Each lock's turn in this process: the end of the last writer's take, swap and release. Writers
 * in this process take turns here before the lock file. Two that spell the file's path differently,
 * as through a link to its folder, have separate turns; the lock file keeps those apart.
 */
const turns = new Map<string, Promise<void>>();

/**
 * The IDs of the locks this process's writers hold now. A lock that names this process with any
 * other ID was left behind, as when its removal failed.
 */
const held = new Set<string>();

/** Waits for the lock's turn in this process; answers how to end it. */
async function turnFor(lock: string): Promise<() => void> {
  const before = turns.get(lock) ?? Promise.resolve();
  let end!: () => void;
  const mine = new Promise<void>((resolve) => {
    end = resolve;
  });
  const after = before.then(() => mine);
  turns.set(lock, after);
  await before;
  return () => {
    end();
    if (turns.get(lock) === after) turns.delete(lock);
  };
}

/** Windows refuses to create a file whose delete is still pending with these, as in use. */
const IN_USE_CODES: ReadonlySet<string | undefined> = new Set(["EPERM", "EACCES", "EBUSY"]);

/**
 * A lock that can't be read is still being written for this long; then it's taken over. Only a
 * drive without hard links, or an older Nido, leaves one (`createLock`).
 */
const LOCK_WRITE_MS = 10_000;

/** How many times a held lock is tried, LOCK_RETRY_MS apart: a swap takes milliseconds. */
const LOCK_TRIES = 250;
const LOCK_RETRY_MS = 20;

/**
 * How many times a lock's removal is tried, LOCK_RETRY_MS apart: about as long as a refused rename
 * is, since a virus scanner or indexer can hold the lock open too. One left behind would name a
 * running process, so every other process's writes would wait for it and fail.
 */
const REMOVE_TRIES = 64;

/** Whose a lock is, and which of its writers' takes; the ID only matters to that process. */
type LockHolder = ProcessIdentity & { id?: unknown };

function isLockHolder(value: unknown): value is LockHolder {
  return (
    typeof value === "object" &&
    value !== null &&
    "pid" in value &&
    typeof value.pid === "number" &&
    "startedAt" in value &&
    (value.startedAt === null || typeof value.startedAt === "string")
  );
}

/** The lock's text and whose it is: null when there's none, `who` null when it can't be read. */
async function readLock(
  fs: FileLockSystem,
  path: string,
): Promise<{ text: string; who: LockHolder | null } | null> {
  let text: string;
  try {
    if (!fs.readBytes) return { text: "", who: null };
    text = new TextDecoder().decode(await fs.readBytes(path));
  } catch (error) {
    return fileErrorCode(error) === "ENOENT" ? null : { text: "", who: null };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return { text, who: isLockHolder(parsed) ? parsed : null };
  } catch {
    return { text, who: null };
  }
}

/** Whether a lock read as `lock` belongs to no running writer. */
async function isStale(fs: FileLockSystem, path: string, lock: { who: LockHolder | null }) {
  if (lock.who) {
    const self = await currentProcessIdentity();
    if (lock.who.pid === self.pid && lock.who.startedAt === self.startedAt) {
      return typeof lock.who.id !== "string" || !held.has(lock.who.id);
    }
    return !(await isProcessRunning(lock.who));
  }
  const changed = (await fs.describe(path))?.mtimeMs;
  return changed === undefined || Date.now() - changed > LOCK_WRITE_MS;
}

/**
 * Takes the lock for the file at `path` and answers how to let it go, or null when a running
 * writer still holds it after every try. `wait` sleeps between tries.
 */
export async function takeFileLock(
  fs: FileLockSystem,
  path: string,
  wait: (ms: number) => Promise<void>,
  platform: NodeJS.Platform = process.platform,
): Promise<(() => Promise<void>) | null> {
  const lock = fileLockPath(path);
  const id = createId();
  const text = `${JSON.stringify({ ...(await currentProcessIdentity()), id })}\n`;
  const endTurn = await turnFor(lock);
  // Before the lock is written, so no other writer here can take it for one left behind.
  held.add(id);
  const end = () => {
    held.delete(id);
    endTurn();
  };
  try {
    if (!(await takeInTurn(fs, path, text, wait, platform))) {
      end();
      return null;
    }
  } catch (error) {
    end();
    throw error;
  }
  return async () => {
    try {
      await removeLock(fs, lock, wait);
    } finally {
      end();
    }
  };
}

/** Removes the lock, trying again while it's refused. One still left is this process's to take over. */
async function removeLock(
  fs: FileLockSystem,
  lock: string,
  wait: (ms: number) => Promise<void>,
): Promise<void> {
  for (let tried = 1; ; tried++) {
    try {
      await fs.remove(lock);
      return;
    } catch {
      if (tried === REMOVE_TRIES) return;
      await wait(LOCK_RETRY_MS);
    }
  }
}

/** Writes the lock during this process's turn; false when another writer holds it to the end. */
async function takeInTurn(
  fs: FileLockSystem,
  path: string,
  text: string,
  wait: (ms: number) => Promise<void>,
  platform: NodeJS.Platform,
): Promise<boolean> {
  const lock = fileLockPath(path);
  for (let tried = 0; tried < LOCK_TRIES; tried++) {
    if (await createLock(fs, path, lock, text, platform)) return true;
    const found = await readLock(fs, lock);
    if (found === null) {
      // Let go since, so try again at once; on Windows its delete may still be pending.
      if (platform === "win32") await wait(LOCK_RETRY_MS);
      continue;
    }
    if (await isStale(fs, lock, found)) {
      if (await removeStaleLock(fs, path, text, wait, platform)) continue;
    }
    await wait(LOCK_RETRY_MS);
  }
  return false;
}

/**
 * Creates a lock file for the file at `path`; false when there's one already, or Windows still has
 * one in use. It appears with its text in it, so a process stopped here leaves no empty lock for
 * the next writer to wait out. The temp file is named as the file's own, so an interrupted
 * transfer's cleanup finds it.
 */
async function createLock(
  fs: FileLockSystem,
  path: string,
  lock: string,
  text: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  try {
    const temp = nidoTempName(path, createId());
    return await placeLock(fs, lock, text, platform, undefined, false, temp);
  } catch (error) {
    const code = fileErrorCode(error);
    if (code === "EEXIST" || (platform === "win32" && IN_USE_CODES.has(code))) return false;
    throw error;
  }
}

/**
 * Removes the lock left behind at `path`'s lock, one writer at a time; false when another is doing
 * so or the removal is refused, such as while a scanner has it open.
 */
async function removeStaleLock(
  fs: FileLockSystem,
  path: string,
  text: string,
  wait: (ms: number) => Promise<void>,
  platform: NodeJS.Platform,
): Promise<boolean> {
  const lock = fileLockPath(path);
  const takeover = fileLockTakeoverPath(path);
  if (!(await createLock(fs, path, takeover, text, platform))) {
    // Left behind too, by a writer that stopped right here.
    const found = await readLock(fs, takeover);
    if (found && (await isStale(fs, takeover, found))) {
      await fs.remove(takeover).catch(() => undefined);
    }
    return false;
  }
  try {
    // Read again: another writer may have removed that lock and taken its own since.
    const found = await readLock(fs, lock);
    if (found && (await isStale(fs, lock, found))) await fs.remove(lock);
    return true;
  } catch {
    return false;
  } finally {
    await removeLock(fs, takeover, wait);
  }
}
