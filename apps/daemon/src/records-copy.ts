import { cp, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  acquireCatalogLock,
  catalogLockPath,
  fileErrorCode,
  loadRegisteredNests,
  plainFileErrorReason,
} from "@nido/core";

/** How many copies of the Nests' records the state folder keeps: the newest three. */
export const RECORDS_COPIES_KEPT = 3;

/** How long a copy waits for a catalog refresh in progress, such as the paused monitor's last one. */
const CATALOG_WAIT_MS = 60_000;

/** Where the copies go: one folder per handover, named by its time, one folder per Nest inside. */
export function recordsCopiesFolder(stateFolder: string): string {
  return join(stateFolder, "records-copies");
}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return false;
    throw error;
  }
}

/**
 * A dev monitor may migrate records that Git doesn't track. For manual recovery, copy each
 * registered Nest's `.nido` to `<state folder>/records-copies/<time>/<Nest ID>/` under its catalog
 * lock, so a running refresh finishes first and the copy never holds half of one. Then keep only
 * the newest `RECORDS_COPIES_KEPT` copies and return the new copy's folder.
 */
export async function copyNestRecords(
  homePath: string,
  stateFolder: string,
  now: Date = new Date(),
  catalogWaitMs = CATALOG_WAIT_MS,
): Promise<string> {
  const folder = recordsCopiesFolder(stateFolder);
  // Colons aren't allowed in Windows file names. ISO times sort by name.
  const target = join(folder, now.toISOString().replaceAll(":", "-"));
  await mkdir(target, { recursive: true });
  for (const nest of await loadRegisteredNests(homePath)) {
    const records = join(nest.rootPath, ".nido");
    if (!(await isFolder(records))) continue;
    const lock = catalogLockPath(nest.rootPath);
    try {
      const release = await acquireCatalogLock(nest.rootPath, undefined, catalogWaitMs);
      try {
        await cp(records, join(target, nest.id), {
          recursive: true,
          verbatimSymlinks: true,
          filter: (source) => source !== lock,
        });
      } finally {
        await release();
      }
    } catch (error) {
      const reason =
        fileErrorCode(error) === undefined
          ? "its catalog stayed busy"
          : plainFileErrorReason(error);
      throw new Error(
        `Unable to back up the .nido folder in Nest (${nest.slug}), so the dev build didn't start: ${reason}.`,
      );
    }
  }
  const copies = (await readdir(folder)).sort();
  for (const old of copies.slice(0, Math.max(0, copies.length - RECORDS_COPIES_KEPT))) {
    await rm(join(folder, old), { recursive: true, force: true });
  }
  return target;
}
