import { mkdir, open, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isProcessAlive } from "@nido/core";
import { startedAfter } from "./process-start.js";

function lockPath(stateFolder: string): string {
  return join(stateFolder, "lock.json");
}

type LockRecord = { pid?: number; startedAt?: string };

async function readLock(path: string): Promise<LockRecord> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    if (typeof parsed === "object" && parsed !== null) {
      const pid = Reflect.get(parsed, "pid");
      const startedAt = Reflect.get(parsed, "startedAt");
      return {
        pid: typeof pid === "number" ? pid : undefined,
        startedAt: typeof startedAt === "string" ? startedAt : undefined,
      };
    }
  } catch {
    // A missing or invalid lock names no pid.
  }
  return {};
}

async function readLockPid(path: string): Promise<number | undefined> {
  return (await readLock(path)).pid;
}

/**
 * Whether the lock's process still holds it: it's alive, and didn't start after the lock was
 * written. A monitor that crashed leaves its process ID to whichever program gets it next. When
 * the start time can't be read, a live process holds it.
 */
async function isLockHeld(lock: LockRecord): Promise<boolean> {
  if (!lock.pid || !isProcessAlive(lock.pid)) return false;
  return (await startedAfter(lock.pid, lock.startedAt)) !== true;
}

/** The process ID the lock in `stateFolder` names, if any. */
export function readDaemonLockPid(stateFolder: string): Promise<number | undefined> {
  return readLockPid(lockPath(stateFolder));
}

/**
 * Removes the lock when this process holds it. `bun --watch` reruns the daemon in the same
 * process, so the last run's lock still names this pid. Call it only before taking the lock.
 */
export async function clearOwnDaemonLock(stateFolder: string): Promise<void> {
  await clearDaemonLockOf(stateFolder, process.pid);
}

/** Removes the lock when it names `pid`. */
export async function clearDaemonLockOf(stateFolder: string, pid: number): Promise<void> {
  const path = lockPath(stateFolder);
  if ((await readLockPid(path)) === pid) await rm(path, { force: true });
}

/**
 * Takes the lock in `stateFolder`, or gives null while another monitor holds it. A lock left by a
 * monitor that's gone, or that names no process, is taken over.
 */
export async function tryAcquireDaemonLock(
  stateFolder: string,
): Promise<(() => Promise<void>) | null> {
  const path = lockPath(stateFolder);
  await mkdir(dirname(path), { recursive: true });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(path, "wx");
      await handle.writeFile(
        `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`,
      );
      await handle.close();
      return async () => {
        await rm(path, { force: true });
      };
    } catch (error) {
      if (!(
        typeof error === "object" &&
        error &&
        "code" in error &&
        Reflect.get(error, "code") === "EEXIST"
      )) {
        throw error;
      }
      // An invalid stale lock names no pid and is removed below.
      if (await isLockHeld(await readLock(path))) return null;
      await rm(path, { force: true });
    }
  }
  throw new Error("Unable to take the background monitor's lock.");
}

export async function acquireDaemonLock(stateFolder: string): Promise<() => Promise<void>> {
  const release = await tryAcquireDaemonLock(stateFolder);
  if (release) return release;
  const pid = await readDaemonLockPid(stateFolder);
  throw new Error(`Unable to start the background monitor: it's already running (pid ${pid}).`);
}
