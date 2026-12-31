import {
  daemonStateFolder,
  isProcessAlive,
  isSameProcess,
  noDaemonStateFolderMessage,
  readHandoverRecord,
  type HandoverRecord,
  type NidoCopy,
  type RecordedProcess,
} from "@nido/core";
import { thisCopy } from "./copy.js";
import {
  consumeStopRequestAt,
  createProcessCheck,
  pausedStopRequestPath,
  removeGoneTakenOverNotes,
  removeHandoverRecordOf,
  removePausedRecordOf,
  thisProcess,
  writePausedRecord,
} from "./handover-records.js";
import { acquireDaemonLock, tryAcquireDaemonLock } from "./lock.js";
import { monitorHome, type DaemonRuntimeOptions } from "./runtime.js";
import { stateIn, stopLockHolder } from "./stop.js";

/** How often the paused monitor looks at the dev monitor that holds the monitor. */
const PAUSED_CHECK_MS = 1000;

/** How long the paused monitor waits for the lock after the dev monitor stops. */
const RESUME_LOCK_MS = 5000;

type ProcessCheck = (recorded: RecordedProcess) => Promise<boolean>;

/** Whether the handover record's dev monitor, and what started it, still run. */
async function holdsMonitor(record: HandoverRecord, isRunning: ProcessCheck): Promise<boolean> {
  if (!(await isRunning(record))) return false;
  return record.starter === null || (await isRunning(record.starter));
}

/**
 * The installed service monitors only while there's no handover record. It pauses for a dev
 * monitor and resumes automatically when that monitor is gone. A stop request returns from either
 * state. SIGINT and SIGTERM exit the process.
 */
export async function runServiceMonitor(options: DaemonRuntimeOptions): Promise<void> {
  const stateFolder = options.stateFolder ?? daemonStateFolder(options.homePath);
  if (!stateFolder) throw new Error(noDaemonStateFolderMessage());
  const copy = await thisCopy();
  await removeGoneTakenOverNotes(stateFolder).catch(() => undefined);
  const isRunning = createProcessCheck();
  for (;;) {
    const record = await readHandoverRecord(stateFolder);
    if (record && (await holdsMonitor(record, isRunning))) {
      if ((await pause(options.homePath, stateFolder, copy, isRunning)) === "stop") return;
    } else if (record) {
      await endDevMonitor(options.homePath, stateFolder, record);
    }
    const releaseLock = record
      ? await takeLockAfterDevMonitor(stateFolder)
      : await acquireDaemonLock(stateFolder);
    if (!releaseLock) continue;
    const end = await monitorHome({
      ...options,
      stateFolder,
      releaseLock,
      copy,
      role: "service",
      yieldWhen: async () => ((await readHandoverRecord(stateFolder)) ? "paused" : null),
      // The dev monitor it pauses for keeps the Chats service.
      handsOverChatsService: async (end) => end === "paused",
    });
    if (end === "signal") process.exit(0);
    if (end !== "paused") return;
  }
}

/**
 * Retry because the dev monitor clears its status before it releases the lock.
 * If another dev build writes a handover record, return null so the service can pause again.
 */
async function takeLockAfterDevMonitor(stateFolder: string): Promise<(() => Promise<void>) | null> {
  const started = Date.now();
  while (Date.now() - started < RESUME_LOCK_MS) {
    if (await readHandoverRecord(stateFolder)) return null;
    const release = await tryAcquireDaemonLock(stateFolder);
    if (release) return release;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return acquireDaemonLock(stateFolder);
}

/**
 * Ends a dev monitor the record names that's gone, or whose starting process is gone, and
 * removes its record. A dev monitor that still holds the lock is stopped the way `nido daemon
 * stop` does it.
 */
async function endDevMonitor(
  homePath: string,
  stateFolder: string,
  record: HandoverRecord,
): Promise<void> {
  const { health } = await stateIn(homePath, stateFolder);
  if (health && isProcessAlive(health.pid)) await stopLockHolder(homePath, stateFolder);
  await removeHandoverRecordOf(stateFolder, record);
}

/**
 * Stays paused, without the lock, while the handover record names a dev monitor that runs, and
 * whose starting process runs. It checks every second, and its own stop request every 100ms.
 * Gives `resume` once it should monitor again, with the dev monitor ended and its record removed,
 * or `stop` when it was asked to stop.
 */
async function pause(
  homePath: string,
  stateFolder: string,
  copy: NidoCopy,
  isRunning: ProcessCheck,
): Promise<"resume" | "stop"> {
  const me = thisProcess();
  await consumeStopRequestAt(pausedStopRequestPath(stateFolder));
  await writePausedRecord(stateFolder, {
    schema: "nido.daemon-paused.v1",
    ...me,
    copy,
    since: me.startedAt,
  });
  const onSignal = () => {
    void removePausedRecordOf(stateFolder, me).finally(() => process.exit(0));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    let lastCheck = Date.now();
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (await consumeStopRequestAt(pausedStopRequestPath(stateFolder))) return "stop";
      if (Date.now() - lastCheck < PAUSED_CHECK_MS) continue;
      lastCheck = Date.now();
      // Only the dev monitor the record names counts: after a takeover, the newest.
      const record = await readHandoverRecord(stateFolder);
      if (!record) return "resume";
      if (await holdsMonitor(record, isRunning)) continue;
      await endDevMonitor(homePath, stateFolder, record);
      // A newer dev build may have written its record meanwhile: it pauses again for that one.
      const now = await readHandoverRecord(stateFolder);
      if (!now || isSameProcess(now, record)) return "resume";
    }
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await removePausedRecordOf(stateFolder, me);
  }
}
