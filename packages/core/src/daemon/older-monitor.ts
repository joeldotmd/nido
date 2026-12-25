import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { processCommandLine } from "../filesystem/process-command-line.js";
import { isProcessAlive } from "../filesystem/process-liveness.js";
import { readDaemonHealthFile } from "./daemon-health.js";

// Monitors from before the state folder kept their files in the Home's `.nido/daemon/`. Delete
// these once no supported install runs a monitor that old.

/** The folder an older monitor wrote in the Home. */
export function olderMonitorFolder(homePath: string): string {
  return join(homePath, ".nido", "daemon");
}

/** Where an older monitor looks for its stop request. It clears its status once it stops. */
export function olderMonitorStopRequestPath(homePath: string): string {
  return join(olderMonitorFolder(homePath), "stop-requested");
}

/**
 * Older monitors use `run --home` without `--state-dir`. Allow quoted Home paths from Windows
 * launchers.
 */
export function runsOlderMonitorFor(commandLine: string, homePath: string): boolean {
  if (/(^|\s)--state-dir(\s|=|$)/.test(commandLine)) return false;
  const home = homePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\s)run\\s+--home\\s+("${home}"|${home})(\\s|$)`).test(commandLine);
}

/**
 * Synced status may name an unrelated local PID. Confirm the Home and command line before
 * reporting `running`. Return `files` for leftovers or null without a folder.
 */
export async function olderMonitorAt(homePath: string): Promise<"running" | "files" | null> {
  const folder = olderMonitorFolder(homePath);
  const health = await readDaemonHealthFile(join(folder, "status.json")).catch(() => null);
  if (
    health &&
    resolve(health.homePath) === resolve(homePath) &&
    isProcessAlive(health.pid) &&
    runsOlderMonitorFor((await processCommandLine(health.pid)) ?? "", health.homePath)
  ) {
    return "running";
  }
  return existsSync(folder) ? "files" : null;
}
