import {
  daemonStateFolder,
  isProcessAlive,
  isSameProcess,
  isDaemonServiceInstalled,
  noDaemonStateFolderMessage,
  readHandoverRecord,
  readPausedRecord,
  type HandoverRecord,
  type NidoCopy,
  type PausedRecord,
  type RecordedProcess,
} from "@nido/core";
import { chatsServiceLaunch } from "./chats-service.js";
import { thisCopy } from "./copy.js";
import {
  isRecordedProcessRunning,
  namesThisProcess,
  removeGoneTakenOverNotes,
  removeHandoverRecordOf,
  takenOverNoteForThisProcess,
  thisProcess,
  writeHandoverRecord,
  writeTakenOverNote,
} from "./handover-records.js";
import { clearDaemonHealth } from "./health.js";
import { clearOwnDaemonLock, tryAcquireDaemonLock } from "./lock.js";
import { copyNestRecords } from "./records-copy.js";
import { monitorHome, runDaemon, type DaemonRuntimeOptions } from "./runtime.js";
import { stateIn, stopLockHolder, waitUntil } from "./stop.js";
import { wordIndexLaunch } from "./word-index.js";

// Deliberate wording.

export const PAUSED_LINE =
  "The installed background monitor is now paused. It will start again when you stop this dev build.";

export function takeoverLine(checkout: string, previous: string): string {
  return `The background monitor is now running this dev build (\`${checkout}\`). The background monitor from the previous dev build (\`${previous}\`) has stopped.`;
}

export function takenOverLine(by: string): string {
  return `The background monitor was taken over by the dev build from \`${by}\`. This dev build keeps running its API and Web app.`;
}

/** For `nido daemon` in a checkout, which has no API or Web app. */
export function takenOverRunLine(by: string): string {
  return `The background monitor was taken over by the dev build from \`${by}\`.`;
}

export const STOPPED_LINE = "Dev build stopped.";
export const STOPPED_RUNNING_AGAIN_LINE = "Dev build stopped. Background monitor is running again.";
export const STOPPED_NOT_STARTED_LINE =
  "Dev build stopped. Background monitor hasn't been started again. Run `nido daemon status` to check.";
export const STOPPED_BY_COMMAND_LINE =
  "Another `nido` command stopped the background monitor, so this dev build has stopped too.";
export const PAUSE_TIMEOUT_MESSAGE =
  "Unable to pause the installed background monitor within 5 seconds. Run `nido daemon status` to check.";
export const TAKEOVER_TIMEOUT_MESSAGE =
  "Unable to take over the background monitor: another monitor is still running. Run `nido daemon status` to check.";

// A running monitor that can't pause (an installed version from before the handover, or one run
// in a terminal) is stopped, as before.
export const SERVICE_STOPPED_LINE =
  "Stopped the nido-daemon service so this copy's daemon can run.";
export const SERVICE_NOTE =
  "The nido-daemon service is still stopped. To bring it back, run `nido daemon install` from the copy of Nido it should use.";

/** The process that starts a dev monitor, such as `nido web`, puts its process ID here. */
export const DEV_STARTER_ENV = "NIDO_DEV_STARTER_PID";

/** The process `env` names as the dev monitor's starter, or null. */
export function starterFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): RecordedProcess | null {
  const pid = Number(env[DEV_STARTER_ENV]);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  // It started before this process, so it ran by now.
  return { pid, startedAt: new Date().toISOString() };
}

/**
 * How a dev monitor ended:
 * - `taken-over`: a newer dev build holds the monitor now (`by` is its checkout). Also for a
 *   `bun --watch` rerun of a monitor that was taken over, which stays idle (`rerun`).
 * - `stopped-by-command`: `nido daemon stop`, `restart`, `install`, `uninstall` or `nido home use`
 *   ended it, or its record was removed.
 * - `signal`: SIGINT or SIGTERM, after it printed its stop sentence (none with a starter, which
 *   prints it).
 */
export type DevMonitorEnd =
  | { end: "taken-over"; by: string; rerun: boolean }
  | { end: "stopped-by-command" }
  | { end: "signal" };

export type DevMonitorOptions = DaemonRuntimeOptions & {
  /** The process that started it (`nido web`), or null. */
  starter: RecordedProcess | null;
  print: (line: string) => void;
  /** Whether this account has the service installed. This computer's by default. */
  serviceInstalled?: () => boolean;
  /** How long it waits for the lock, for a paused monitor to run again, or for one to stop (5s). */
  timeoutMs?: number;
};

/**
 * The dev monitor started by `bun run dev`, `nido daemon` in a checkout or `nido web` runs only
 * while its handover record names it. It writes its own handover record at every start, which is
 * what pauses the service's monitor. Only when that monitor pauses are each Nest's records copied
 * (`copyNestRecords`) before the first refresh. A monitor that can't pause is stopped.
 *
 * When it takes over from another dev monitor, it also leaves a note preventing the previous
 * monitor from taking back control, and ends it if it doesn't yield in time. A `bun --watch` rerun
 * keeps the same process identity and the record still names it, so it skips handover or stays idle
 * after takeover.
 */
export async function runDevMonitor(options: DevMonitorOptions): Promise<DevMonitorEnd> {
  const { homePath, print } = options;
  const timeoutMs = options.timeoutMs ?? 5000;
  const stateFolder = options.stateFolder ?? daemonStateFolder(homePath);
  if (!stateFolder) throw new Error(noDaemonStateFolderMessage());
  const copy = await thisCopy();
  await removeGoneTakenOverNotes(stateFolder).catch(() => undefined);
  const note = await takenOverNoteForThisProcess(stateFolder);
  if (note) return { end: "taken-over", by: note.by, rerun: true };

  const start = await handOver(homePath, stateFolder, copy, options.starter, timeoutMs, print);
  // Started alongside another dev build, whose record came last: that one holds the monitor.
  if ("newer" in start) return { end: "taken-over", by: start.newer, rerun: false };
  const { me } = start;
  const end = await monitorHome({
    ...options,
    stateFolder,
    releaseLock: start.releaseLock,
    copy,
    role: "dev",
    onReady: () => {
      if (start.previous) print(takeoverLine(copy.folder, start.previous));
      options.onReady?.();
    },
    yieldWhen: async () => {
      const record = await readHandoverRecord(stateFolder);
      if (!record) return "record-gone";
      return isSameProcess(record, me) ? null : "taken-over";
    },
    // A newer dev build, or the paused service's monitor once this one stops, keeps the Chats
    // service. `nido daemon stop` stops the paused one first, so then the service stops too.
    handsOverChatsService: async (end) => {
      if (end === "taken-over") return true;
      const paused = await readPausedRecord(stateFolder);
      return paused !== null && (await isRecordedProcessRunning(paused));
    },
  });

  // A newer dev build took over: by writing its record, or by ending this one when it didn't let go.
  const takenOver = await takenOverNoteForThisProcess(stateFolder);
  if (takenOver || end === "taken-over") {
    const record = await readHandoverRecord(stateFolder);
    return { end: "taken-over", by: takenOver?.by ?? record?.copy.folder ?? "", rerun: false };
  }
  // Read before the record goes, as the paused monitor removes its own once it runs again.
  const paused = await readPausedRecord(stateFolder);
  await removeHandoverRecordOf(stateFolder, me);
  if (end !== "signal") return { end: "stopped-by-command" };
  if (!options.starter) {
    print(
      await devBuildStopSentence(homePath, stateFolder, {
        paused,
        stoppedService: start.stoppedService,
        serviceInstalled: options.serviceInstalled,
        timeoutMs,
      }),
    );
  }
  return { end: "signal" };
}

type HandoverStart = {
  me: RecordedProcess;
  releaseLock: () => Promise<void>;
  /** The checkout of the dev build it took over from. */
  previous: string | null;
  /** It stopped a monitor that couldn't pause. */
  stoppedService: boolean;
};

/** Writes the handover record, waits for the lock and says what it took over. */
async function handOver(
  homePath: string,
  stateFolder: string,
  copy: NidoCopy,
  starter: RecordedProcess | null,
  timeoutMs: number,
  print: (line: string) => void,
): Promise<HandoverStart | { newer: string }> {
  const record = await readHandoverRecord(stateFolder);
  // A `bun --watch` rerun: the record still names this process, and the handover is done.
  if (record && (await namesThisProcess(record))) {
    const { health } = await stateIn(homePath, stateFolder);
    if (health?.pid === process.pid) await clearDaemonHealth(stateFolder);
    await clearOwnDaemonLock(stateFolder);
    const releaseLock = await takeLock(stateFolder, record, timeoutMs);
    if (releaseLock === "not-named") return newerDevBuild(stateFolder);
    if (!releaseLock) throw new Error(TAKEOVER_TIMEOUT_MESSAGE);
    return { me: record, releaseLock, previous: null, stoppedService: false };
  }

  const { health } = await stateIn(homePath, stateFolder);
  const holder = health && isProcessAlive(health.pid) ? health : null;
  const previousRecord = record && (await isRecordedProcessRunning(record)) ? record : null;
  let previous = previousRecord?.copy.folder ?? null;
  // A dev monitor that holds the lock without a record, as when its record was removed.
  if (!previous && holder?.role === "dev" && holder.pid !== process.pid) {
    previous = holder.copy?.folder ?? null;
  }
  const paused = await readPausedRecord(stateFolder);
  const pausing =
    !previous &&
    (holder?.role === "service" || (paused !== null && (await isRecordedProcessRunning(paused))));
  let stoppedService = false;
  if (holder && !previous && !pausing && holder.pid !== process.pid) {
    stoppedService = await stopLockHolder(homePath, stateFolder);
    if (stoppedService) print(SERVICE_STOPPED_LINE);
  }

  const me: HandoverRecord = {
    schema: "nido.daemon-handover.v1",
    ...thisProcess(),
    copy,
    starter,
  };
  // The paused monitor never sees a moment without a record: this one replaces the last in one
  // step. The previous dev monitor gets its note first, so it never reads itself as stopped.
  if (previousRecord) {
    await writeTakenOverNote(stateFolder, {
      schema: "nido.daemon-taken-over.v1",
      pid: previousRecord.pid,
      startedAt: previousRecord.startedAt,
      by: copy.folder,
    });
  }
  await writeHandoverRecord(stateFolder, me);

  let releaseLock = await takeLock(stateFolder, me, timeoutMs);
  if (!releaseLock && previous) {
    // The previous dev monitor didn't let go: it hangs, or `bun --watch` holds it after a code
    // error. It's ended the way `nido daemon stop` does it.
    await stopLockHolder(homePath, stateFolder, timeoutMs);
    releaseLock = await takeLock(stateFolder, me, timeoutMs);
  }
  if (releaseLock === "not-named") return newerDevBuild(stateFolder);
  if (!releaseLock) {
    await removeHandoverRecordOf(stateFolder, me);
    throw new Error(pausing ? PAUSE_TIMEOUT_MESSAGE : TAKEOVER_TIMEOUT_MESSAGE);
  }
  try {
    // Only when the installed monitor pauses: not at a takeover between dev builds.
    if (pausing) {
      await copyNestRecords(homePath, stateFolder);
      print(PAUSED_LINE);
    }
  } catch (error) {
    await releaseLock();
    await removeHandoverRecordOf(stateFolder, me);
    throw error;
  }
  return { me, releaseLock, previous, stoppedService };
}

/** The checkout of the dev build whose record replaced this one's. */
async function newerDevBuild(stateFolder: string): Promise<{ newer: string }> {
  return { newer: (await readHandoverRecord(stateFolder))?.copy.folder ?? "" };
}

/**
 * Waits up to `timeoutMs` for the lock, while the record still names `me`. Null when it didn't
 * come free; `not-named` when another dev build wrote its record meanwhile.
 */
async function takeLock(
  stateFolder: string,
  me: RecordedProcess,
  timeoutMs: number,
): Promise<(() => Promise<void>) | "not-named" | null> {
  const started = Date.now();
  for (;;) {
    const record = await readHandoverRecord(stateFolder);
    if (!record || !isSameProcess(record, me)) return "not-named";
    const release = await tryAcquireDaemonLock(stateFolder);
    if (release) return release;
    if (Date.now() - started >= timeoutMs) return null;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export type DevBuildStop = {
  /** The paused monitor's record, read while this dev build still held the monitor, or null. */
  paused: PausedRecord | null;
  /** This dev build's monitor stopped a monitor that couldn't pause. */
  stoppedService: boolean;
  /** Whether this account has the service installed. This computer's by default. */
  serviceInstalled?: () => boolean;
  /** How long it waits for the paused monitor to run again (5s). */
  timeoutMs?: number;
};

/**
 * A dev build's stop sentence, once the paused monitor runs again, or after `timeoutMs`. The dev
 * monitor prints it, or `nido web` when it started the monitor.
 */
export async function devBuildStopSentence(
  homePath: string,
  stateFolder: string,
  stop: DevBuildStop,
): Promise<string> {
  const installed = (stop.serviceInstalled ?? (() => isDaemonServiceInstalled()))();
  if (stop.stoppedService) return installed ? SERVICE_NOTE : STOPPED_LINE;
  if (!stop.paused || !(await isRecordedProcessRunning(stop.paused))) return STOPPED_LINE;
  try {
    await waitUntil(
      async () => {
        const { state, health } = await stateIn(homePath, stateFolder);
        return state === "running" && health?.role === "service";
      },
      "start",
      stop.timeoutMs ?? 5000,
    );
    return STOPPED_RUNNING_AGAIN_LINE;
  } catch {
    return STOPPED_NOT_STARTED_LINE;
  }
}

/**
 * `nido daemon`: in an installed copy, a monitor that can't pause, as before. In a checkout, a
 * dev monitor, which exits once it's taken over or stopped by another command.
 */
export async function runMonitorInTerminal(
  homePath: string,
  print: (line: string) => void,
): Promise<void> {
  if ((await thisCopy()).installed) {
    await runDaemon({
      homePath,
      chatsService: chatsServiceLaunch(homePath),
      wordIndex: wordIndexLaunch(homePath),
    });
    return;
  }
  const result = await runDevMonitor({
    homePath,
    starter: null,
    print,
    chatsService: chatsServiceLaunch(homePath),
    wordIndex: wordIndexLaunch(homePath),
  });
  if (result.end === "taken-over") print(takenOverRunLine(result.by));
  else if (result.end === "stopped-by-command") print(STOPPED_BY_COMMAND_LINE);
  process.exit(0);
}
