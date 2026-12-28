import { fileErrorCode } from "./file-errors.js";
import { olderStartTime, processStartTime } from "./process-start-time.js";

/**
 * EPERM still indicates a live process, possibly under another account. Only ESRCH means gone.
 * Rethrow other errors.
 */
export function isProcessAlive(
  pid: number,
  kill: (pid: number, signal: number) => unknown = process.kill,
): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    const code = fileErrorCode(error);
    if (code === "EPERM") return true;
    if (code === "ESRCH") return false;
    throw error;
  }
}

/** A process named so that another process can tell whether it still runs. */
export type ProcessIdentity = { pid: number; startedAt: string | null };

let current: Promise<ProcessIdentity> | undefined;

/** This process's identity. Asked once: it doesn't change. */
export function currentProcessIdentity(): Promise<ProcessIdentity> {
  current ??= processStartTime(process.pid).then((startedAt) => ({
    pid: process.pid,
    startedAt,
  }));
  return current;
}

/**
 * Compare start times to detect PID reuse. Fall back to the PID alone if either time is
 * unavailable.
 */
export async function isProcessRunning(
  identity: ProcessIdentity,
  deps: {
    isAlive?: (pid: number) => boolean;
    startTime?: (pid: number) => Promise<string | null>;
    olderStartTime?: (pid: number, stored: string) => Promise<string | null>;
  } = {},
): Promise<boolean> {
  if (!(deps.isAlive ?? isProcessAlive)(identity.pid)) return false;
  if (identity.startedAt === null) return true;
  const startedAt = await (deps.startTime ?? processStartTime)(identity.pid);
  if (startedAt === null || startedAt === identity.startedAt) return true;
  const older = await (deps.olderStartTime ?? olderStartTime)(identity.pid, identity.startedAt);
  return older === identity.startedAt;
}
