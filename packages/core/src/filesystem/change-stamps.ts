import { basename, dirname, join } from "node:path";
import { nodeFileSystem, type FileSystem, type FileSystemDetails } from "./filesystem.js";
import { isStampTrusted } from "./stamp-trust.js";

/** How many entries a seed looks at at once, so a large folder can't flood the file system. */
const SEED_CONCURRENCY = 32;

type Stamp = { value: string; trusted: boolean };

export type ChangeStampFileSystem = Pick<FileSystem, "readdir"> &
  Required<Pick<FileSystem, "describe">>;

/**
 * Drops events that leave an entry's kind, size and modified time alone. Windows reports reads as
 * changes while last-access updates are on, and Linux reports `chmod` and access-time changes.
 */
export type ChangeStamps = {
  /**
   * Call it after the folder's watcher starts, so nothing in between is missed. It keeps a stamp
   * an event already set.
   */
  seed(folder: string): Promise<void>;
  /**
   * False only for a `"change"` event that leaves the entry's stamp as it was. `name` may be a
   * path below `folder`, as recursive watchers report.
   */
  changed(eventType: string, folder: string, name: string | null): Promise<boolean>;
  /** Forgets the stamps of the entries directly in `folder`, once its watcher stops. */
  forget(folder: string): void;
  /** Whether the entry at `name` in `folder` was a folder when it was last stamped. */
  wasFolder(folder: string, name: string): boolean;
};

export function createChangeStamps(
  options: { fs?: ChangeStampFileSystem; now?: () => number } = {},
): ChangeStamps {
  const fs = options.fs ?? nodeFileSystem;
  const now = options.now ?? Date.now;
  // By folder, then by name, so a folder's stamps go in one step when its watcher stops.
  const folders = new Map<string, Map<string, Stamp>>();

  const stampOf = (details: FileSystemDetails): Stamp => ({
    value: `${details.kind}:${details.size ?? ""}:${details.mtimeNs ?? ""}`,
    trusted: isStampTrusted(details.mtimeMs, now()),
  });
  const get = (path: string) => folders.get(dirname(path))?.get(basename(path));
  const set = (path: string, stamp: Stamp) => {
    const folder = dirname(path);
    const stamps = folders.get(folder) ?? new Map<string, Stamp>();
    stamps.set(basename(path), stamp);
    folders.set(folder, stamps);
  };
  // Undefined when the entry couldn't be looked at, null when it's gone.
  const describe = (path: string) => fs.describe(path).catch(() => undefined);

  return {
    async seed(folder) {
      const names = await fs.readdir(folder).catch(() => []);
      const paths = [folder, ...names.map((name) => join(folder, name))];
      let next = 0;
      const stampRest = async () => {
        for (let path = paths[next++]; path !== undefined; path = paths[next++]) {
          const details = await describe(path);
          if (details && get(path) === undefined) set(path, stampOf(details));
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(SEED_CONCURRENCY, paths.length) }, stampRest),
      );
    },

    async changed(eventType, folder, name) {
      if (!name) return true;
      const path = join(folder, name);
      if (eventType !== "change") {
        // The name may belong to another entry now.
        folders.get(dirname(path))?.delete(basename(path));
        return true;
      }
      let target = path;
      let details = await describe(path);
      // Bun on Linux reports a folder's own attribute change to the folder's watcher, under the
      // folder's own name.
      if (details === null && name === basename(folder)) {
        target = folder;
        details = await describe(folder);
      }
      if (!details) return true;
      const stamp = stampOf(details);
      const last = get(target);
      set(target, stamp);
      return last === undefined || !last.trusted || last.value !== stamp.value;
    },

    forget(folder) {
      folders.delete(folder);
    },

    wasFolder(folder, name) {
      return get(join(folder, name))?.value.startsWith("directory:") === true;
    },
  };
}
