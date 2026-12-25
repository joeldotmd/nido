import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  daemonStateFolder,
  formatDuration,
  isDaemonServiceInstalled,
  noDaemonStateFolderMessage,
  olderMonitorAt,
  olderMonitorStopRequestPath,
  readDaemonHealth,
  readDaemonState,
  readHandoverRecord,
  readPausedRecord,
  type DaemonHealth,
  type DaemonServiceLocation,
  type DaemonState,
  type RecordedProcess,
} from "@nido/core";
import {
  activateDaemonAutostart,
  deactivateDaemonAutostart,
  installDaemonAutostart,
  planDaemonAutostart,
  readWindowsLauncherHome,
  startDaemonAutostart,
  uninstallDaemonAutostart,
  type AutostartOptions,
  type AutostartPlan,
} from "./autostart.js";
import { isRecordedProcessRunning, removeHandoverRecordOf } from "./handover-records.js";
import { requestDaemonStop } from "./health.js";
import {
  DaemonTimeoutError,
  stateIn,
  stopLockHolder,
  stopPausedMonitor,
  waitUntil,
} from "./stop.js";
import { runDaemon, type DaemonRuntimeOptions } from "./runtime.js";

function entryPath(): string {
  return fileURLToPath(new URL("./index.ts", import.meta.url));
}

/**
 * Where to find each Home's monitor files. `env` decides the state folder (Core's
 * `daemonStateFolder`), this process's by default. Tests pass one from `temporaryLocatorEnv`, so
 * nothing lands in the real state folder.
 */
export type DaemonPlaceOptions = { env?: Readonly<Record<string, string | undefined>> };

function stateFolderOf(homePath: string, options: DaemonPlaceOptions): string | null {
  return daemonStateFolder(homePath, { env: options.env });
}

function requireStateFolder(homePath: string, options: DaemonPlaceOptions): string {
  const folder = stateFolderOf(homePath, options);
  if (!folder) throw new Error(noDaemonStateFolderMessage());
  return folder;
}

/**
 * Waits until the monitor runs (`start`) or its status is gone (`stop`), and names that in the
 * error. A status that says `stopping` reads as stopped, but its monitor may still hold the lock.
 */
function waitForDaemon(
  homePath: string,
  action: "start" | "stop",
  options: DaemonPlaceOptions & { timeoutMs?: number } = {},
): Promise<void> {
  return waitUntil(
    async () => {
      const status = await ownStatus(homePath, options);
      return action === "start" ? status.state === "running" : status.health === null;
    },
    action,
    options.timeoutMs,
  );
}

export type DaemonStatus = DaemonState;

/**
 * The monitor's state for this Home, as Core decides it (`readDaemonState`). `olderMonitor: false`
 * skips looking for an older monitor, which can start a process: for callers that only need this
 * monitor's state.
 */
export function getDaemonStatus(
  homePath: string,
  options: DaemonPlaceOptions & { olderMonitor?: boolean } = {},
): Promise<DaemonStatus> {
  return readDaemonState(homePath, {
    stateFolder: stateFolderOf(homePath, options),
    olderMonitor: options.olderMonitor,
  });
}

/** This monitor's state, without looking for an older one: for waits and checks run often. */
function ownStatus(homePath: string, options: DaemonPlaceOptions): Promise<DaemonStatus> {
  return getDaemonStatus(homePath, { ...options, olderMonitor: false });
}

/**
 * Stops a monitor from before the state folder that runs for this Home on this computer, through
 * its old stop request in `.nido/daemon/`. It clears its status there once it stops. Without this,
 * the new code sees nothing to stop, and `install` or `restart` would wait for a status the old
 * process never writes in the new folder.
 */
async function stopOlderMonitor(homePath: string, timeoutMs?: number): Promise<boolean> {
  if ((await olderMonitorAt(homePath)) !== "running") return false;
  await requestDaemonStop(olderMonitorStopRequestPath(homePath));
  await waitUntil(async () => (await olderMonitorAt(homePath)) !== "running", "stop", timeoutMs);
  return true;
}

function launchWindowsStartup(plan: AutostartPlan): void {
  const child = spawn(process.env.ComSpec ?? "cmd.exe", ["/c", plan.targetPath], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
}

async function startInstalledDaemon(plan: AutostartPlan): Promise<void> {
  if (plan.platform === "win32") launchWindowsStartup(plan);
  else await startDaemonAutostart(plan);
}

export async function installDaemonForHome(
  homePath: string,
  options: StopForStartOptions &
    Pick<AutostartOptions, "platform" | "targetPath" | "activate"> = {},
): Promise<AutostartPlan> {
  const stateFolder = requireStateFolder(homePath, options);
  await stopOlderMonitor(homePath);
  // During a handover, install wins: both monitors stop, and the service starts afresh.
  if (await readHandoverRecord(stateFolder)) {
    await stopDaemonForStart(homePath, "install", options);
  }
  const plan = await installDaemonAutostart({
    homePath,
    stateFolder,
    entryPath: entryPath(),
    platform: options.platform,
    targetPath: options.targetPath,
    activate: options.activate,
  });
  if (process.platform === "win32" && (await ownStatus(homePath, options)).state !== "running") {
    launchWindowsStartup(plan);
  }
  await waitForDaemon(homePath, "start", options);
  return plan;
}

/**
 * Stop this Home's monitors, including older ones in `.nido/daemon/`. Return whether any were
 * running. During handover, stop the paused service before the active dev monitor so the service
 * can't take over again. Allow `timeoutMs` per stop (5s by default). See `stopLockHolder` for
 * timeout handling.
 */
export async function stopDaemon(
  homePath: string,
  options: DaemonPlaceOptions & { timeoutMs?: number } = {},
): Promise<boolean> {
  const stoppedOlder = await stopOlderMonitor(homePath, options.timeoutMs);
  const folder = stateFolderOf(homePath, options);
  if (!folder) return stoppedOlder;
  const handover = await readHandoverRecord(folder);
  const stoppedPaused = await stopPausedMonitor(folder, options.timeoutMs);
  const stopped = await stopLockHolder(homePath, folder, options.timeoutMs);
  // Its dev build lives on without a monitor, or it was ended or had crashed. Either way the next
  // service's monitor mustn't pause for it.
  if (handover) await removeHandoverRecordOf(folder, handover);
  return stoppedOlder || stoppedPaused || stopped;
}

/**
 * The process the service runs for this Home: the paused service's monitor during a handover,
 * else the monitor that holds the lock, unless that's a dev build's.
 */
async function serviceProcess(homePath: string, folder: string): Promise<RecordedProcess | null> {
  const paused = await readPausedRecord(folder);
  if (paused && (await isRecordedProcessRunning(paused))) return paused;
  const { health } = await stateIn(homePath, folder);
  if (!health || health.role === "dev") return null;
  return { pid: health.pid, startedAt: health.startedAt };
}

/** How long `restart` and `install` wait for the service's process to exit (30s). */
const SERVICE_EXIT_TIMEOUT_MS = 30_000;

type StopForStartOptions = DaemonPlaceOptions & {
  timeoutMs?: number;
  /** How long to wait for the service's process to exit once its monitor stopped (30s). */
  exitTimeoutMs?: number;
};

/**
 * Stop the monitor as `stopDaemon` does, then wait for the service's process to exit so the service
 * can start again. A monitor clears its status before its process exits, and the exit can take
 * seconds while a refresh finishes. systemd and launchd ignore a start while that process runs, and
 * won't start it again after its clean exit. `action` names the command in the timeout error.
 */
async function stopDaemonForStart(
  homePath: string,
  action: "restart" | "install",
  options: StopForStartOptions,
): Promise<void> {
  const folder = stateFolderOf(homePath, options);
  const service = folder ? await serviceProcess(homePath, folder) : null;
  await stopDaemon(homePath, options);
  if (!service) return;
  const timeoutMs = options.exitTimeoutMs ?? SERVICE_EXIT_TIMEOUT_MS;
  try {
    await waitUntil(async () => !(await isRecordedProcessRunning(service)), "stop", timeoutMs);
  } catch (error) {
    if (!(error instanceof DaemonTimeoutError)) throw error;
    throw new Error(
      `Unable to ${action} the background monitor: its old process (pid ${service.pid}) is still running after ${formatDuration(timeoutMs).spoken}.`,
    );
  }
}

export type DaemonRestartOptions = StopForStartOptions &
  Pick<AutostartOptions, "platform" | "targetPath"> & {
    /** Starts the installed service. Tests pass a fake, so they never start the real one. */
    start?: (plan: AutostartPlan) => Promise<void>;
  };

/**
 * Stops the monitor, then starts the installed service as it is, still running the copy of Nido
 * it was installed from. `nido daemon install` is what points it at another copy.
 */
export async function restartDaemonForHome(
  homePath: string,
  options: DaemonRestartOptions = {},
): Promise<AutostartPlan> {
  const plan = planDaemonAutostart({
    homePath,
    entryPath: entryPath(),
    platform: options.platform,
    targetPath: options.targetPath,
  });
  if (!isDaemonServiceInstalled(plan)) throw new Error(NOT_INSTALLED_MESSAGE);
  await stopDaemonForStart(homePath, "restart", options);
  await (options.start ?? startInstalledDaemon)(plan);
  await waitForDaemon(homePath, "start", options);
  return plan;
}

// Callers put their own "Unable to …" in front (`writing-style.md`, "Error Messages").
const NOT_INSTALLED_MESSAGE = "Daemon not installed. Run nido daemon install first.";

/** Whether this account has the background monitor's service installed, for any Home. */
export function isDaemonInstalled(options: DaemonServiceLocation = {}): boolean {
  return isDaemonServiceInstalled(options);
}

export type DaemonMoveOptions = DaemonPlaceOptions &
  DaemonServiceLocation & {
    /**
     * Unloads the installed service, and loads it again once it's rewritten. Tests pass fakes, so
     * they never touch the real service.
     */
    service?: {
      unload(plan: AutostartPlan): Promise<void>;
      load(plan: AutostartPlan): Promise<void>;
    };
  };

async function loadInstalledDaemon(plan: AutostartPlan): Promise<void> {
  await activateDaemonAutostart(plan);
  if (plan.platform === "win32") launchWindowsStartup(plan);
}

/**
 * Move the installed background monitor to `toHome`. Stop the monitor for `fromHome` (the Home
 * saved before, or null if none) and, on Windows, for the Home the installed launcher runs. Then
 * reinstall the service for `toHome` using this copy of Nido and wait for it to run. Throws when
 * the service isn't installed.
 */
export async function moveDaemonToHome(
  fromHome: string | null,
  toHome: string,
  options: DaemonMoveOptions = {},
): Promise<AutostartPlan> {
  const service = {
    entryPath: entryPath(),
    platform: options.platform,
    targetPath: options.targetPath,
  };
  const current = planDaemonAutostart({ homePath: toHome, ...service });
  if (!isDaemonServiceInstalled(current)) throw new Error(NOT_INSTALLED_MESSAGE);
  // Stopped by request, the monitor exits cleanly, so the service manager doesn't start it again.
  // On Windows that's the only way to stop it, since its launcher isn't a service. So the
  // launcher's Home is stopped too: it may not be the Home saved before.
  const launcherHome =
    current.platform === "win32" ? await readWindowsLauncherHome(current.targetPath) : null;
  for (const home of new Set([fromHome, launcherHome])) if (home) await stopDaemon(home, options);
  const { unload, load } = options.service ?? {
    unload: deactivateDaemonAutostart,
    load: loadInstalledDaemon,
  };
  // Unload first: `systemctl enable --now` won't restart a running service, and `launchctl
  // bootstrap` refuses one that's loaded. It also stops a monitor whose Home wasn't saved.
  await unload(current);
  const plan = await installDaemonAutostart({
    homePath: toHome,
    stateFolder: requireStateFolder(toHome, options),
    ...service,
    activate: false,
  });
  await load(plan);
  await waitForDaemon(toHome, "start", options);
  return plan;
}

/**
 * Stops the monitor (an older one too), removes the service, then this computer's state folder for
 * the Home. When the stop fails, it throws and changes nothing: the folder holds a live monitor's
 * lock, and without it a later install would run a second monitor. It leaves an older Nido's
 * `.nido/daemon/` alone: in a synced Home it may still be another computer's.
 */
export async function uninstallDaemonForHome(
  homePath: string,
  options: DaemonPlaceOptions & Pick<AutostartOptions, "platform" | "targetPath" | "activate"> = {},
): Promise<AutostartPlan> {
  await stopDaemon(homePath, options);
  const plan = await uninstallDaemonAutostart({
    homePath,
    entryPath: entryPath(),
    platform: options.platform,
    targetPath: options.targetPath,
    activate: options.activate,
  });
  const folder = stateFolderOf(homePath, options);
  if (folder) await rm(folder, { recursive: true, force: true });
  return plan;
}

export { DaemonTimeoutError, planDaemonAutostart, readDaemonHealth, runDaemon };
export {
  DEV_STARTER_ENV,
  devBuildStopSentence,
  runMonitorInTerminal,
  SERVICE_STOPPED_LINE,
  STOPPED_BY_COMMAND_LINE,
  STOPPED_LINE,
  takenOverLine,
} from "./dev-monitor.js";
export { CHATS_SERVICE_ENV } from "./chats-service.js";
export { runServiceMonitor } from "./service-monitor.js";
export {
  planUserService,
  readServiceStatus,
  runServiceCommands,
  type ServicePlan,
  type ServiceSpec,
  type ServiceStatus,
} from "./user-service.js";
export type { AutostartOptions, AutostartPlan, DaemonHealth, DaemonRuntimeOptions };
