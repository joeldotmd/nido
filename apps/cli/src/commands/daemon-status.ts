import {
  daemonDisplayState,
  daemonStateLabel,
  type DaemonDisplayState,
  type DaemonState,
} from "@nido/core";
import { secondary } from "../ui/style.js";

/** A time span in words, for a sentence: "12 seconds", "3 minutes", "1 hour", "2 days". */
export function durationWords(ms: number): string {
  const units = [
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
  ] as const;
  for (const [unit, size] of units) {
    const count = Math.floor(ms / size);
    if (count >= 1) return `${count} ${unit}${count === 1 ? "" : "s"}`;
  }
  const seconds = Math.max(1, Math.floor(ms / 1000));
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
}

/** How long ago `time` was, in words, or null when `time` can't be read as a time. */
function since(time: string | null | undefined, now: Date): string | null {
  const at = time ? Date.parse(time) : Number.NaN;
  if (Number.isNaN(at)) return null;
  return durationWords(Math.max(0, now.getTime() - at));
}

const NEXT_STEP = {
  "not-responding": "Run `nido daemon restart` to restart it.",
  stopped: "Run `nido daemon restart` to start it.",
  "not-installed": "Run `nido daemon install` to install it.",
} as const;

/** Replaces the "stopped" step when the last stop left changes unrecorded. */
const UNFINISHED_CHANGES =
  "Some recent changes aren't in your history yet. You can add them by running `nido daemon restart`.";

/**
 * The first line: which copy the monitor runs from, and its state. Without a status, or with one
 * from an older monitor, there's no copy to name, so it's the label line.
 */
function stateLine(state: DaemonState, display: DaemonDisplayState, now: Date): string {
  const label = daemonStateLabel(display);
  const pausedLine = pausedForDevBuild(state, label);
  if (pausedLine) return pausedLine;
  const copy = state.health?.copy;
  if (copy) {
    const runs = copy.installed
      ? `the installed copy (\`${copy.folder}\`)`
      : `the dev build from \`${copy.folder}\``;
    return `Background monitor is running ${runs} and is ${label.toLowerCase()}.`;
  }
  const catchingUpFor = display === "catching-up" ? since(state.catchingUpSince, now) : null;
  return catchingUpFor
    ? `Background monitor: ${label} for ${catchingUpFor}`
    : `Background monitor: ${label}`;
}

/**
 * While a dev build holds the monitor and the installed one is paused: the dev monitor's state, or
 * that it has stopped while its dev build runs. Null otherwise.
 */
function pausedForDevBuild(state: DaemonState, label: string): string | null {
  const { handover, paused, health } = state;
  if (!handover || !paused) return null;
  const checkout = handover.copy.folder;
  const installed = paused.copy.folder;
  if (health?.pid === handover.pid && state.state !== "stopped") {
    return `Background monitor is running the dev build from \`${checkout}\` and is ${label.toLowerCase()}. The installed background monitor (\`${installed}\`) is paused in the meantime.`;
  }
  return `Background monitor from the dev build (\`${checkout}\`) has stopped. The installed background monitor (\`${installed}\`) stays paused until you stop this dev build.`;
}

/** What `nido daemon status` prints for `state`, as of `now`. */
export function daemonStatusLines(state: DaemonState, now: Date): string[] {
  const display = daemonDisplayState(state.state, state.catchingUpSince);
  const lines = [stateLine(state, display, now)];
  const heartbeat = display === "not-responding" ? since(state.health?.updatedAt, now) : null;
  if (heartbeat) lines.push(`Its last heartbeat was ${heartbeat} ago.`);
  // With an older monitor running, its line below says what to do. While a dev build holds the
  // monitor, stopping the dev build is what brings the installed one back.
  const devBuildHolds = state.handover !== null && state.paused !== null;
  if (
    display !== "up-to-date" &&
    display !== "catching-up" &&
    state.olderMonitor !== "running" &&
    !devBuildHolds
  ) {
    const unfinished = display === "stopped" && state.unfinishedChanges;
    lines.push(unfinished ? UNFINISHED_CHANGES : NEXT_STEP[display]);
  }
  if (state.olderMonitor === "running") {
    lines.push(
      "An older version of the background monitor is running for this Home. Run `nido daemon restart` to replace it.",
    );
  } else if (state.olderMonitor === "files") {
    lines.push(
      secondary(
        "`.nido/daemon/` is from an older Nido and isn't used anymore. You can delete it once every computer that uses this Home runs this version.",
      ),
    );
  }
  if (!state.health || state.state === "stopped") return lines;
  lines.push(`PID: ${state.health.pid}`);
  for (const nest of state.health.nests) {
    const catalogedAgo = since(nest.lastReconcileAt, now);
    const cataloged = catalogedAgo && `last cataloged ${catalogedAgo} ago`;
    if (state.state === "running" && nest.pendingSince) {
      const pendingFor = since(nest.pendingSince, now);
      lines.push(`${nest.slug}: catching up${pendingFor ? ` for ${pendingFor}` : ""}`);
    } else if (state.state === "running") {
      lines.push(`${nest.slug}: up to date${cataloged ? `, ${cataloged}` : ""}`);
    } else if (cataloged) {
      lines.push(`${nest.slug}: ${cataloged}`);
    }
  }
  return lines;
}

/** Every `nido daemon` action. `nido daemon` alone runs the monitor in the terminal. */
export const DAEMON_ACTIONS = ["install", "status", "stop", "restart", "uninstall"] as const;
export type DaemonCliAction = (typeof DAEMON_ACTIONS)[number];

const FAILED_ACTION: Record<DaemonCliAction, string> = {
  install: "install",
  uninstall: "uninstall",
  restart: "restart",
  stop: "stop",
  status: "check",
};

/**
 * The error line for a failed `nido daemon <action>`, or for `nido daemon` alone (no action),
 * which shows the monitor's own error. The actions name themselves in front, unless the error
 * already starts with "Unable to".
 */
export function daemonErrorLine(action: DaemonCliAction | undefined, message: string): string {
  if (action === undefined || message.startsWith("Unable to")) return message;
  return `Unable to ${FAILED_ACTION[action]} the background monitor: ${message}`;
}
