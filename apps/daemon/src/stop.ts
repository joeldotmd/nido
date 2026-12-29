import {
  fileErrorCode,
  formatDuration,
  isProcessAlive,
  readDaemonState,
  readPausedRecord,
  type DaemonHealth,
  type DaemonState,
} from "@nido/core";
import {
  consumeStopRequestAt,
  isRecordedProcessRunning,
  pausedStopRequestPath,
} from "./handover-records.js";
import { clearDaemonHealth, daemonStopRequestPath, requestDaemonStop } from "./health.js";
import { clearDaemonLockOf, readDaemonLockPid } from "./lock.js";
import { startedAfter } from "./process-start.js";

/** How long `nido daemon stop` gives the Chats service's running turns before it ends the service. */
export const CHATS_TURNS_WAIT_MS = 10_000;

/**
 * How long a stopping monitor works on changes it hasn't recorded, for all Nests together. It runs
 * alongside the wait for the Chats service, so `stopLockHolder` has time for both.
 */
export const FINISH_CHANGES_MS = 10_000;

/**
 * The monitor didn't start or stop in time. Its message is complete ("Unable to start the
 * background monitor within 5 seconds."), so callers show it as is.
 */
export class DaemonTimeoutError extends Error {
  constructor(action: "start" | "stop", timeoutMs: number) {
    super(`Unable to ${action} the background monitor within ${formatDuration(timeoutMs).spoken}.`);
    this.name = "DaemonTimeoutError";
  }
}

/** Waits until `reached` says yes, and names `action` in the error when it doesn't in time. */
export async function waitUntil(
  reached: () => Promise<boolean>,
  action: "start" | "stop",
  timeoutMs = 5000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await reached()) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  if (await reached()) return;
  throw new DaemonTimeoutError(action, timeoutMs);
}

/** The monitor's state in `folder`, without looking for an older monitor. */
export function stateIn(homePath: string, folder: string): Promise<DaemonState> {
  return readDaemonState(homePath, { stateFolder: folder, olderMonitor: false });
}

/**
 * Stops the monitor that holds the lock in `folder`, and says whether one was running. A monitor
 * that doesn't answer its stop request within `timeoutMs` (5s) gets SIGTERM, then SIGKILL, each
 * with the same wait, once its process is confirmed to be that monitor. One whose status says it's
 * stopping gets `CHATS_TURNS_WAIT_MS` more, since it first gives the Chats service's running turns
 * that long, and meanwhile finishes its waiting changes (`FINISH_CHANGES_MS`). When the process ID
 * went to another program after the monitor crashed, its status and lock are only cleared.
 */
export async function stopLockHolder(
  homePath: string,
  folder: string,
  timeoutMs?: number,
): Promise<boolean> {
  const { state, health } = await stateIn(homePath, folder);
  // One that's not responding is asked too while its process is alive: a hung monitor still
  // holds the lock.
  if (!health || !isProcessAlive(health.pid)) return false;
  // One that crashed may have left its process ID to another program, which never answers.
  if (state === "not-responding" && (await processHolder(folder, health)) === "other") {
    await clearCrashedMonitor(homePath, folder, health.pid);
    return false;
  }
  await requestDaemonStop(daemonStopRequestPath(folder));
  const gone = async () => (await stateIn(homePath, folder)).health === null;
  try {
    await waitUntil(
      async () => (await stateIn(homePath, folder)).health?.state !== "running",
      "stop",
      timeoutMs,
    );
    await waitUntil(gone, "stop", (timeoutMs ?? 5000) + CHATS_TURNS_WAIT_MS);
  } catch (error) {
    if (!(error instanceof DaemonTimeoutError)) throw error;
    const holder = await processHolder(folder, health);
    if (holder === "unknown") throw error;
    if (holder === "other") {
      await clearCrashedMonitor(homePath, folder, health.pid);
      return false;
    }
    // A hung monitor never reads its request, and can't run its SIGTERM handler either.
    await endProcess(health.pid, timeoutMs);
    if ((await stateIn(homePath, folder)).health?.pid === health.pid) {
      await clearDaemonHealth(folder);
    }
  }
  return true;
}

/**
 * Stops the service's monitor while it's paused, and says whether one was. It reads its own stop
 * request; one that doesn't answer in `timeoutMs` gets SIGTERM, then SIGKILL.
 */
export async function stopPausedMonitor(folder: string, timeoutMs?: number): Promise<boolean> {
  const paused = await readPausedRecord(folder);
  if (!paused || !(await isRecordedProcessRunning(paused))) return false;
  await requestDaemonStop(pausedStopRequestPath(folder));
  try {
    await waitUntil(async () => !(await isRecordedProcessRunning(paused)), "stop", timeoutMs);
  } catch (error) {
    if (!(error instanceof DaemonTimeoutError)) throw error;
    await endProcess(paused.pid, timeoutMs);
  }
  // A request it never read would stop the next paused monitor.
  await consumeStopRequestAt(pausedStopRequestPath(folder));
  return true;
}

/** Clears the status and lock a crashed monitor left, while they still name `pid`. */
async function clearCrashedMonitor(homePath: string, folder: string, pid: number): Promise<void> {
  if ((await stateIn(homePath, folder)).health?.pid === pid) {
    await clearDaemonHealth(folder);
  }
  await clearDaemonLockOf(folder, pid);
}

/**
 * Who holds `health`'s process ID now. `monitor` when the lock names it and its process started
 * no later than the status's `startedAt`. `other` when it started after: the monitor crashed and
 * another program got its process ID, even since this computer started. `unknown` when the start
 * time can't be read or the lock names another process, so nothing gets signaled.
 */
async function processHolder(
  folder: string,
  health: DaemonHealth,
): Promise<"monitor" | "other" | "unknown"> {
  const later = await startedAfter(health.pid, health.startedAt);
  if (later === null) return "unknown";
  if (later) return "other";
  return (await readDaemonLockPid(folder)) === health.pid ? "monitor" : "unknown";
}

/** Ends `pid` with SIGTERM, then SIGKILL, waiting up to `timeoutMs` for each. */
export async function endProcess(pid: number, timeoutMs?: number): Promise<void> {
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    try {
      process.kill(pid, signal);
    } catch (error) {
      // It may have exited meanwhile.
      if (fileErrorCode(error) === "ESRCH") return;
      throw error;
    }
    try {
      await waitUntil(async () => !isProcessAlive(pid), "stop", timeoutMs);
      return;
    } catch (error) {
      if (signal === "SIGKILL") throw error;
    }
  }
}
