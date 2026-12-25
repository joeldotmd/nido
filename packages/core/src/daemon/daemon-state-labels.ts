// Imports nothing, so every client, the Web app included, can show the same words.

/**
 * - `running`: its process is alive and its heartbeat is fresh.
 * - `not-responding`: a status whose heartbeat is old or whose process is gone. Nido treats it as
 *   stopped.
 * - `stopped`: no status, or one that says it's stopping.
 * - `not-installed`: no status and no service.
 */
export type DaemonStateName = "running" | "not-responding" | "stopped" | "not-installed";

/** What people read: `running` splits into up to date and catching up. */
export type DaemonDisplayState =
  "up-to-date" | "catching-up" | "not-responding" | "stopped" | "not-installed";

const LABELS: Record<DaemonDisplayState, string> = {
  "up-to-date": "Up to date",
  "catching-up": "Catching up",
  "not-responding": "Not responding",
  stopped: "Stopped",
  "not-installed": "Not installed",
};

/** A running monitor is catching up while any Nest has a change it hasn't cataloged yet. */
export function daemonDisplayState(
  state: DaemonStateName,
  catchingUpSince: string | null,
): DaemonDisplayState {
  if (state !== "running") return state;
  return catchingUpSince === null ? "up-to-date" : "catching-up";
}

export function daemonStateLabel(state: DaemonDisplayState): string {
  return LABELS[state];
}
