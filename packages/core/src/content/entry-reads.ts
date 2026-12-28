import type { FileSystem, FileSystemDetails } from "../filesystem/filesystem.js";
import { limiter } from "./catalog-parallel-read.js";

// Maximum number of entries one listing can read at a time.
const LISTING_READS = 16;

// All listings in this process share this limit. It leaves room for other listings even when one
// is waiting on a slow drive.
const runShared = limiter(32);

/**
 * Reads items concurrently and returns results in input order. After a failure, it stops
 * assigning items, waits for pending reads, and throws the first error in input order. Never
 * call `readInOrder` from `read`. If every read holds a slot while waiting for another, none can
 * finish.
 */
export async function readInOrder<T, R>(
  items: readonly T[],
  read: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  const failures: { index: number; error: unknown }[] = [];
  let next = 0;
  const readOn = async () => {
    while (failures.length === 0 && next < items.length) {
      const index = next++;
      try {
        results[index] = await runShared(() => read(items[index]!));
      } catch (error) {
        failures.push({ index, error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LISTING_READS, items.length) }, readOn));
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
