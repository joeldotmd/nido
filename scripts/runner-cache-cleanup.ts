// Bun retains every downloaded version. Bound cache growth without a lock by installing into the
// newest `bun-<milliseconds since 1970>` generation. When it exceeds the size limit, start an
// empty generation for the current lockfile. Existing installs keep using the old one. Wait until
// its replacement has outlived the longest possible job before deleting it.
//
// Remove only old generations and this script's `removing-*` folders. Log removal failures without
// throwing so later jobs can retry. Each `playwright install` removes browser builds no checkout
// on the machine needs. `.github/actions/check` logs those removals.
import { lstat, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";

/** Where the cleanup reports. A `warning` is something a person should look at. */
export type Log = (line: string, level?: "warning") => void;

const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(2)} GB`;

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** A `.catch` handler that returns `fallback` when the path is gone, and rethrows anything else. */
const orIfMissing =
  <T>(fallback: T) =>
  (error: unknown): T => {
    if (errorCode(error) === "ENOENT") return fallback;
    throw error;
  };

// How many files a size check looks up at once. Unbounded, a multi-GB cache can run out of file
// handles (EMFILE). On the real 0.69 GB cache (89k files) this takes 0.8s, against 0.3s
// unbounded and 3.5s one file at a time.
const sizeBatch = 64;

/**
 * Measure a folder without following symlinks. Count vanished files and folders as zero because
 * concurrent installs move temporary files. Propagate other errors to avoid undercounting and
 * preventing cache rotation.
 */
export async function folderSize(folder: string): Promise<number> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(orIfMissing([]));
  let total = 0;
  for (const entry of entries.filter((candidate) => candidate.isDirectory())) {
    total += await folderSize(path.join(folder, entry.name));
  }
  const files = entries.filter((candidate) => !candidate.isDirectory());
  for (let start = 0; start < files.length; start += sizeBatch) {
    const sizes = await Promise.all(
      files.slice(start, start + sizeBatch).map(async (entry) => {
        const info = await lstat(path.join(folder, entry.name)).catch(orIfMissing(undefined));
        return info?.size ?? 0;
      }),
    );
    total += sizes.reduce((sum, size) => sum + size, 0);
  }
  return total;
}

export type Generation = { name: string; createdAt: number };

/**
 * The Bun cache generations among a cache root's folder names, oldest first. The plain `bun`
 * folder from before generations counts as the oldest.
 */
export function generations(names: string[]): Generation[] {
  return names
    .flatMap((name): Generation[] => {
      if (name === "bun") return [{ name, createdAt: 0 }];
      const match = /^bun-(\d+)$/.exec(name);
      return match ? [{ name, createdAt: Number(match[1]) }] : [];
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}

type Limits = { limitBytes: number; replacedMs: number };

const removingPrefix = "removing-";

// Claim a generation by creating `removing-<name>` first. Creating a folder is exclusive on every
// platform, so competing jobs quietly skip the removal. Rename alone is unsafe on Windows because
// two jobs can open the same folder before either renames its handle and both succeed.
async function remove(root: string, name: string, log: Log, why: string) {
  const removing = path.join(root, `${removingPrefix}${name}`);
  try {
    await mkdir(removing);
  } catch (error) {
    if (errorCode(error) !== "EEXIST") {
      log(`Unable to remove ${name}: ${(error as Error).message}`, "warning");
    }
    return;
  }
  try {
    await rename(path.join(root, name), path.join(removing, name));
  } catch (error) {
    // Drop the empty claim, so the next job tries again. ENOENT: it's already gone.
    await rm(removing, { recursive: true, force: true }).catch(() => {});
    if (errorCode(error) !== "ENOENT") {
      log(`Unable to remove ${name}: ${(error as Error).message}`, "warning");
    }
    return;
  }
  try {
    await rm(removing, { recursive: true, force: true, maxRetries: 3 });
    log(`Removed ${name}: ${why}.`);
  } catch (error) {
    log(
      `Unable to finish removing ${name}, a later job finishes it: ${(error as Error).message}`,
      "warning",
    );
  }
}

/**
 * Deletes `removing-*` folders that nothing has touched for `abandonedMs`: removals cut short by a
 * crash or a delete that failed. A removal in progress changes its folder within seconds, so it's
 * never one of them.
 */
async function removeAbandoned(
  root: string,
  names: string[],
  abandonedMs: number,
  now: number,
  log: Log,
) {
  for (const name of names.filter((candidate) => candidate.startsWith(removingPrefix))) {
    const folder = path.join(root, name);
    try {
      const info = await stat(folder);
      if (now - info.mtimeMs <= abandonedMs) continue;
      await rm(folder, { recursive: true, force: true, maxRetries: 3 });
      log(`Removed ${name}, left over from an earlier cleanup.`);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") {
        log(
          `Unable to remove ${name}, a later job tries again: ${(error as Error).message}`,
          "warning",
        );
      }
    }
  }
}

/**
 * Removes old generations and leftovers, then returns the Bun cache folder this job installs into:
 * the newest generation, or a new one when the newest is over its limit.
 */
export async function bunCacheFor(
  root: string,
  { limitBytes, replacedMs }: Limits,
  log: Log,
  now = Date.now(),
): Promise<string> {
  const names = await readdir(root);
  await removeAbandoned(root, names, replacedMs, now, log);

  const all = generations(names);
  // A generation stopped being the newest when the next one was created.
  for (const [index, generation] of all.slice(0, -1).entries()) {
    const replacedFor = now - (all[index + 1]?.createdAt ?? now);
    if (replacedFor > replacedMs) {
      const minutes = Math.round(replacedFor / 60_000);
      await remove(
        root,
        generation.name,
        log,
        `a newer Bun cache replaced it ${minutes} minutes ago`,
      );
    }
  }

  const newest = all.at(-1);
  if (newest) {
    let size: number;
    try {
      size = await folderSize(path.join(root, newest.name));
    } catch (error) {
      // Failing the job over a size check is worse than rotating one job later.
      log(
        `Unable to measure the Bun cache ${newest.name}, so it stays in use: ${(error as Error).message}`,
        "warning",
      );
      return path.join(root, newest.name);
    }
    if (size <= limitBytes) {
      log(
        `The Bun cache ${newest.name} uses ${gigabytes(size)} of its ${gigabytes(limitBytes)} limit.`,
      );
      return path.join(root, newest.name);
    }
    log(
      `The Bun cache ${newest.name} uses ${gigabytes(size)}, over its ${gigabytes(limitBytes)} limit: starting a new one. The old one is removed once no job can still use it.`,
    );
  }
  const fresh = `bun-${now}`;
  await mkdir(path.join(root, fresh), { recursive: true });
  if (!newest) log(`Started the Bun cache ${fresh}.`);
  return path.join(root, fresh);
}
