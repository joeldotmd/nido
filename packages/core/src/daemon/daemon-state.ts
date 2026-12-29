import { existsSync } from "node:fs";
import { isProcessAlive } from "../filesystem/process-liveness.js";
import {
  readHandoverRecord,
  readPausedRecord,
  type HandoverRecord,
  type PausedRecord,
} from "./daemon-handover.js";
import { readDaemonHealth, unfinishedChangesPath, type DaemonHealth } from "./daemon-health.js";
import {
  daemonStateFolder,
  isDaemonServiceInstalled,
  type DaemonServiceLocation,
} from "./daemon-places.js";
import type { DaemonStateName } from "./daemon-state-labels.js";
import { olderMonitorAt } from "./older-monitor.js";

/** How often the monitor rewrites its status while it runs. */
export const DAEMON_HEARTBEAT_MS = 5000;

/** Allow four missed heartbeats so slow disks don't trigger false alarms. */
export const DAEMON_NOT_RESPONDING_MS = 20_000;

export type DaemonState = {
  state: DaemonStateName;
  health: DaemonHealth | null;
  /** The oldest change a Nest's catalog hasn't caught up with yet, or null. */
  catchingUpSince: string | null;
  /**
   * What a monitor from before the state folder left in the Home (`olderMonitorAt`). Also null
   * when the read skipped that look.
   */
  olderMonitor: "running" | "files" | null;
  /** The dev monitor that holds the monitor, when a dev build does. */
  handover: HandoverRecord | null;
  /** The service's monitor, while it's paused for a dev build. */
  paused: PausedRecord | null;
  /** True while the marker at `unfinishedChangesPath` exists. Startup picks up unfinished changes. */
  unfinishedChanges: boolean;
};

/** Turns a status into a state. Pure: tests pass the clock and the process check. */
export function daemonState(input: {
  health: DaemonHealth | null;
  installed: boolean;
  now: Date;
  isAlive: (pid: number) => boolean;
}): DaemonStateName {
  const { health } = input;
  if (!health) return input.installed ? "stopped" : "not-installed";
  if (health.state === "stopping") return "stopped";
  const age = input.now.getTime() - Date.parse(health.updatedAt);
  // A live PID can belong to a hung monitor or another process. Treat invalid heartbeat times as
  // stale.
  if (!input.isAlive(health.pid) || !(age <= DAEMON_NOT_RESPONDING_MS)) return "not-responding";
  return "running";
}

/** The oldest `pendingSince` of any Nest, or null when every Nest is up to date. */
function oldestPending(health: DaemonHealth | null): string | null {
  const pending = (health?.nests ?? []).flatMap((nest) => nest.pendingSince ?? []);
  if (pending.length === 0) return null;
  return pending.reduce((oldest, time) => (Date.parse(time) < Date.parse(oldest) ? time : oldest));
}

/**
 * Pass `olderMonitor: false` when polling: looking for an older monitor can start a `ps` process
 * on every read. The answer's `olderMonitor` is then null.
 */
export async function readDaemonState(
  homePath: string,
  options: {
    stateFolder?: string | null;
    service?: DaemonServiceLocation;
    now?: Date;
    olderMonitor?: boolean;
  } = {},
): Promise<DaemonState> {
  const stateFolder =
    options.stateFolder === undefined ? daemonStateFolder(homePath) : options.stateFolder;
  const health = stateFolder ? await readDaemonHealth(stateFolder) : null;
  const state = daemonState({
    health,
    installed: isDaemonServiceInstalled(options.service),
    now: options.now ?? new Date(),
    isAlive: isProcessAlive,
  });
  return {
    state,
    health,
    catchingUpSince: oldestPending(health),
    olderMonitor: options.olderMonitor === false ? null : await olderMonitorAt(homePath),
    handover: stateFolder ? await readHandoverRecord(stateFolder) : null,
    paused: stateFolder ? await readPausedRecord(stateFolder) : null,
    unfinishedChanges: stateFolder !== null && existsSync(unfinishedChangesPath(stateFolder)),
  };
}

/**
 * Skip a local refresh only when the running monitor has cataloged all observed changes for this
 * Nest.
 */
export function isDaemonUpToDate(state: DaemonState, nestId: string): boolean {
  if (state.state !== "running") return false;
  const nest = state.health?.nests.find((entry) => entry.id === nestId);
  return nest !== undefined && nest.pendingSince === undefined;
}
