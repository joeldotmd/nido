import { availableParallelism } from "node:os";
import { join, resolve, sep } from "node:path";
import type { FileSystem, FileSystemDetails } from "../filesystem/filesystem.js";
import { limiter } from "./catalog-parallel-read.js";

/**
 * Each blocked read ties up a Bun file thread. Leave at least one thread free when possible. On 1
 * or 2 cores, Bun has only 2 file threads, so allow one read per Nest to keep a second Nest from
 * waiting on the first.
 */
export function entryReadLimits(cores: number): { nest: number; all: number } {
  const all = Math.min(Math.max(cores - 1, 2), 16);
  return { nest: Math.ceil(all / 2), all };
}

export const ENTRY_READS = entryReadLimits(availableParallelism());

const runAny = limiter(ENTRY_READS.all);
const nestLimits = new Map<string, ReturnType<typeof limiter>>();

/**
 * All listings in a Nest share one limit. A trashed item has its own root but still counts toward
 * the original Nest’s limit.
 */
function limitFor(root: string) {
  const [nest = root] = resolve(root).split(`${sep}${join(".nido", "trash")}${sep}`);
  let run = nestLimits.get(nest);
  if (!run) {
    run = limiter(ENTRY_READS.nest);
    nestLimits.set(nest, run);
  }
  return run;
}

/**
 * Reads items concurrently and returns results in input order. After a failure, it stops
 * assigning items, waits for pending reads, and throws the first error in input order. Never
 * call `readInOrder` from `read`. If every read holds a slot while waiting for another, none can
 * finish.
 *
 * Take a slot in the Nest first. Otherwise, reads waiting for that Nest could occupy every shared
 * slot.
 */
export async function readInOrder<T, R>(
  root: string,
  items: readonly T[],
  read: (item: T) => Promise<R>,
): Promise<R[]> {
  const runInNest = limitFor(root);
  const results: R[] = [];
  const failures: { index: number; error: unknown }[] = [];
  let next = 0;
  const readOn = async () => {
    while (failures.length === 0 && next < items.length) {
      const index = next++;
      try {
        results[index] = await runInNest(() => runAny(() => read(items[index]!)));
      } catch (error) {
        failures.push({ index, error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(ENTRY_READS.nest, items.length) }, readOn));
  const [first] = failures.sort((a, b) => a.index - b.index);
  if (first) throw first.error;
  return results;
}

/**
 * Shares one lookup per path between `stat` and `describe`. Create a new wrapper for each
 * listing because cached details never update.
 */
export function detailsOnce<T extends Pick<FileSystem, "stat" | "describe">>(
  fs: T,
): T & Required<Pick<FileSystem, "describe">> {
  const known = new Map<string, Promise<FileSystemDetails | null>>();
  const describe = (path: string) => {
    let details = known.get(path);
    if (!details) {
      details = fs.describe ? fs.describe(path) : fs.stat(path);
      known.set(path, details);
    }
    return details;
  };
  return { ...fs, stat: describe, describe };
}
