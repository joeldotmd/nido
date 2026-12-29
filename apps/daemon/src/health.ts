import { lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  daemonHealthPath,
  fileErrorCode,
  unfinishedChangesPath,
  writeTextFileAtomic,
  type DaemonHealth,
} from "@nido/core";

export function daemonStopRequestPath(stateFolder: string): string {
  return join(stateFolder, "stop-requested");
}

/** Writes `status.json` through Core's atomic write, so a reader never sees half a file. */
export async function writeDaemonHealth(stateFolder: string, health: DaemonHealth): Promise<void> {
  const path = daemonHealthPath(stateFolder);
  await mkdir(dirname(path), { recursive: true });
  await writeTextFileAtomic(path, `${JSON.stringify(health, null, 2)}\n`);
}

// The temp files status writes make next to `status.json`, by this copy
// (`status.json.nido-<id>.tmp`) or older ones (`status.json.<id>.tmp`, `status.json.<pid>.tmp`).
const HEALTH_TEMP_NAME = /^status\.json\..+\.tmp$/;
// A younger temp file may still be in use: a daemon that's stopping can finish a write after it
// lets go of the lock, and `bun --watch` reruns the daemon in the same process.
const HEALTH_TEMP_STALE_MS = 60_000;

/**
 * Deletes the status temp files in the state folder that are older than a minute, which earlier
 * daemons left when they stopped mid-write. Other files in the folder are kept.
 */
export async function removeStaleDaemonHealthTemps(
  stateFolder: string,
  options: { now?: number; remove?: (path: string) => Promise<void> } = {},
): Promise<void> {
  const now = options.now ?? Date.now();
  const remove = options.remove ?? ((path: string) => rm(path, { force: true }));
  const folder = dirname(daemonHealthPath(stateFolder));
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return;
    throw error;
  }
  for (const name of names) {
    if (!HEALTH_TEMP_NAME.test(name)) continue;
    const path = join(folder, name);
    const details = await lstat(path).catch(() => null);
    if (!details?.isFile() || now - details.mtimeMs < HEALTH_TEMP_STALE_MS) continue;
    // A file another program has open (Windows refuses to delete it) shouldn't keep the rest.
    await remove(path).catch(() => undefined);
  }
}

export async function clearDaemonHealth(stateFolder: string): Promise<void> {
  await rm(daemonHealthPath(stateFolder), { force: true });
}

/** Write this before the final refresh so an interrupted stop leaves a warning. */
export async function writeUnfinishedChanges(stateFolder: string, at: Date): Promise<void> {
  const mark = { schema: "nido.daemon-unfinished-changes.v1", at: at.toISOString() };
  await writeTextFileAtomic(unfinishedChangesPath(stateFolder), `${JSON.stringify(mark)}\n`);
}

/** Removes the marker. With `at`, only the one written with that time. */
export async function clearUnfinishedChanges(stateFolder: string, at?: Date): Promise<void> {
  const path = unfinishedChangesPath(stateFolder);
  if (at) {
    const mark = JSON.parse(await readFile(path, "utf8")) as { at?: unknown } | null;
    if (mark?.at !== at.toISOString()) return;
  }
  await rm(path, { force: true });
}

/** Asks a monitor to stop: the one using `stateFolder`, or an older one at its old stop request path. */
export async function requestDaemonStop(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, "stop\n", "utf8");
}

export async function consumeDaemonStopRequest(stateFolder: string): Promise<boolean> {
  const path = daemonStopRequestPath(stateFolder);
  try {
    await readFile(path, "utf8");
  } catch (error) {
    if (
      typeof error === "object" &&
      error &&
      "code" in error &&
      Reflect.get(error, "code") === "ENOENT"
    ) {
      return false;
    }
    throw error;
  }
  await rm(path, { force: true });
  return true;
}

export async function clearDaemonStopRequest(stateFolder: string): Promise<void> {
  await rm(daemonStopRequestPath(stateFolder), { force: true });
}
