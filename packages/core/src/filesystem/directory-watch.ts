import { lstat, readdir } from "node:fs/promises";
import { watch, type FSWatcher } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { createChangeStamps } from "./change-stamps.js";
import { fileErrorCode } from "./file-errors.js";
import { isGitName, isInsideGit, isNidoName, isNidoTempName } from "./nest-exclusions.js";

export type DirectoryWatchSet = {
  /**
   * Returns newly watched or replaced folders. Limit rescanning to changed subtrees or omit
   * `below` for the whole tree.
   */
  refresh(below?: readonly string[]): Promise<string[]>;
  close(): void;
};

/**
 * A folder's identity includes its birth time because Linux can reuse an inode immediately. It's
 * null when the file system reports no inode. Folders that vanish mid-walk are skipped.
 */
async function collectDirectories(rootPath: string): Promise<Map<string, string | null>> {
  const directories = new Map<string, string | null>();

  async function walk(path: string): Promise<void> {
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return;
    directories.set(path, stat.ino === 0 ? null : `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`);
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (isNidoName(entry.name) || isGitName(entry.name)) continue;
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      await walk(join(path, entry.name)).catch((error: unknown) => {
        if (!isMissing(error)) throw error;
      });
    }
  }

  await walk(rootPath);
  return directories;
}

/**
 * Nothing inside `.nido` or `.git` is watched, nor are Nido's temp files: the rename that ends a
 * write is the change. A `.git` appearing or going still counts, since it makes a folder a
 * repository.
 */
function unwatched(path: string | undefined): boolean {
  if (path === undefined) return false;
  const names = path.split("/");
  return (
    names.some((name) => isNidoName(name)) || isInsideGit(path) || isNidoTempName(names.at(-1)!)
  );
}

/**
 * Windows and macOS can report writes inside `.git` as a change or rename of the `.git` folder
 * itself, so Git would signal on every write. Ignore those for a `.git` folder that's still there.
 * Its appearing or going still counts, and so does a change to the `.git` file of a worktree or
 * submodule.
 */
async function isGitFolderChange(
  eventType: string,
  folder: string,
  name: string | undefined,
  wasFolder: (folder: string, name: string) => boolean,
): Promise<boolean> {
  if (!name || !isGitName(name.split("/").at(-1)!)) return false;
  if (eventType !== "change" && !wasFolder(folder, name)) return false;
  const stat = await lstat(join(folder, name)).catch(() => undefined);
  return stat?.isDirectory() === true;
}

/** Whether `path` is `folder` or inside it. */
function within(folder: string, path: string): boolean {
  const rest = relative(folder, path);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
}

/** The folders below each of `bases`. A base that's gone has none. */
async function collectBelow(bases: readonly string[]): Promise<Map<string, string | null>> {
  const directories = new Map<string, string | null>();
  for (const base of bases) {
    const below = await collectDirectories(base).catch((error: unknown) => {
      if (isMissing(error)) return new Map<string, string | null>();
      throw error;
    });
    for (const [path, identity] of below) directories.set(path, identity);
  }
  return directories;
}

function isMissing(error: unknown): boolean {
  const code = fileErrorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
}

/** Whether a folder at the same path is another folder now. Without identities, it never is. */
function replaced(before: string | null, now: string | null): boolean {
  return before !== null && now !== null && before !== now;
}

export async function watchDirectoryTree(
  rootPath: string,
  /** Called with the folder the change happened in. */
  onSignal: (directory: string) => void,
): Promise<DirectoryWatchSet> {
  const watchers = new Map<string, { watcher: FSWatcher; identity: string | null }>();
  let recursiveWatcher: FSWatcher | undefined;
  let closed = false;
  const stamps = createChangeStamps();

  /**
   * Signals `directory` unless the event left the entry's stamp alone or was about a `.git` folder
   * that's still there.
   */
  const signalIfChanged = (
    eventType: string,
    folder: string,
    name: string | undefined,
    directory: string,
  ) => {
    void isGitFolderChange(eventType, folder, name, (at, entry) => stamps.wasFolder(at, entry))
      .then(
        (ignored) => !ignored && stamps.changed(eventType, folder, name ?? null).catch(() => true),
      )
      .then((changed) => {
        if (changed && !closed) onSignal(directory);
      });
  };

  const signalRecursiveChange = (eventType: string, filename: string | Buffer | null) => {
    const relative = filename?.toString().replaceAll("\\", "/");
    if (unwatched(relative)) return;
    signalIfChanged(
      eventType,
      rootPath,
      relative,
      relative ? dirname(join(rootPath, relative)) : rootPath,
    );
  };

  async function refresh(below: readonly string[] = [rootPath]): Promise<string[]> {
    // A walk covers what's below it, so a folder inside another one named isn't walked again.
    const bases = [...new Set(below)]
      .sort()
      .filter((path, index, all) => !all.slice(0, index).some((other) => within(other, path)));
    const wanted = await collectBelow(bases);
    // Closed during the walk: opening watchers now would leak them.
    if (closed) return [];
    for (const [path, { watcher, identity }] of watchers) {
      if (!bases.some((base) => within(base, path))) continue;
      const now = wanted.get(path);
      // A folder removed and made again keeps its path, but its old watcher is dead.
      if (now !== undefined && !replaced(identity, now)) continue;
      watcher.close();
      watchers.delete(path);
      stamps.forget(path);
    }
    const started: string[] = [];
    for (const [path, identity] of wanted) {
      if (watchers.has(path)) continue;
      const watcher = watch(path, { persistent: true }, (eventType, filename) => {
        const name = filename?.toString().replaceAll("\\", "/");
        if (unwatched(name)) return;
        signalIfChanged(eventType, path, name, path);
      });
      watcher.on("error", () => onSignal(path));
      watchers.set(path, { watcher, identity });
      started.push(path);
    }
    // Seed after the watchers start so nothing in between is missed, and before returning so a
    // later read doesn't look like a change. One folder at a time, to spare the file system.
    for (const path of started) await stamps.seed(path);
    return started;
  }

  await refresh();
  if (process.platform === "win32" || process.platform === "darwin") {
    try {
      recursiveWatcher = watch(
        rootPath,
        { persistent: true, recursive: true },
        signalRecursiveChange,
      );
      recursiveWatcher.on("error", () => onSignal(rootPath));
    } catch {
      // Per-directory watchers remain the portable fallback.
    }
  }
  return {
    refresh,
    close() {
      closed = true;
      recursiveWatcher?.close();
      recursiveWatcher = undefined;
      for (const [path, { watcher }] of watchers) {
        watcher.close();
        stamps.forget(path);
      }
      watchers.clear();
    },
  };
}
