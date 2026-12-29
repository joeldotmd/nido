import {
  access,
  chmod,
  chown,
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { constants, createReadStream, type Dirent } from "node:fs";
import { join } from "node:path";
import { fileErrorCode, isMissingPathError } from "./file-errors.js";
import { appendRegularFile, readRegularFile } from "./regular-file.js";

export type FileSystemEntry = {
  kind: "file" | "directory" | "symlink" | "other";
  /** The owning account's ID. Windows has no such ID, and reports 0. */
  owner?: number;
};

export type FileSystemDetails = FileSystemEntry & {
  size?: string;
  mtimeNs?: string;
  mtimeMs?: number;
  /** 0 when the file system doesn't record a creation time. */
  birthtimeMs?: number;
  /** Permission and type bits. */
  mode?: number;
  /** The owning group's ID. Windows has no such ID, and reports 0. */
  group?: number;
  objectKey?: string;
};

export type FileSystemName = Pick<FileSystemEntry, "kind"> & { name: string };

export interface FileSystem {
  stat(path: string): Promise<FileSystemEntry | null>;
  describe?(path: string): Promise<FileSystemDetails | null>;
  readText(path: string): Promise<string>;
  /** Reads a regular file. Refuses a symlink or anything else at `path`. */
  readRegularText?(path: string): Promise<string>;
  readBytes?(path: string): Promise<Uint8Array>;
  readByteChunks?(path: string): AsyncIterable<Uint8Array>;
  writeText(path: string, content: string): Promise<void>;
  /** Appends to a regular file, creating it. Refuses a symlink or anything else at `path`. */
  appendText?(path: string, content: string): Promise<void>;
  /** Creates the file, refusing one already there. `mode` is the new file's permission bits. */
  writeTextExclusive?(path: string, content: string, mode?: number): Promise<void>;
  writeBytesExclusive?(path: string, content: Uint8Array): Promise<void>;
  copyFileExclusive?(source: string, target: string): Promise<void>;
  /** Gives the file at `source` a second name, refusing one already at `target`. */
  linkExclusive?(source: string, target: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  mkdirExclusive?(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  /**
   * Read names and kinds together. For 20,000 files this took about 0.1s,
   * compared with 3s to 4s with a separate `stat` call per file.
   */
  readEntries?(path: string): Promise<FileSystemName[]>;
  /** The path with every symlink in it resolved. The Home's Nest list needs it (`checkRegisterNest`). */
  realpath?(path: string): Promise<string>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  removeFile?(path: string): Promise<void>;
  removeDirectory?(path: string): Promise<void>;
  isWritable(path: string): Promise<boolean>;
  chmod?(path: string, mode: number): Promise<void>;
  chown?(path: string, owner: number, group: number): Promise<void>;
  /** Waits until what was written to the file is on the disk, not only in the system's cache. */
  syncFile?(path: string): Promise<void>;
  /**
   * Waits until the names in a folder are on the disk. Does nothing on Windows, or where the file
   * system can't sync a folder.
   */
  syncFolder?(path: string): Promise<void>;
}

function kindOf(
  value: Pick<Dirent, "isSymbolicLink" | "isDirectory" | "isFile">,
): FileSystemEntry["kind"] {
  if (value.isSymbolicLink()) return "symlink";
  if (value.isDirectory()) return "directory";
  return value.isFile() ? "file" : "other";
}

const CANNOT_SYNC_FOLDER: ReadonlySet<string | undefined> = new Set(["EINVAL", "ENOTSUP"]);

export const nodeFileSystem = {
  async stat(path) {
    try {
      const value = await lstat(path);
      return { kind: kindOf(value), owner: value.uid };
    } catch (error) {
      if (isMissingPathError(error)) return null;
      throw error;
    }
  },
  async describe(path) {
    try {
      const value = await lstat(path, { bigint: true });
      return {
        kind: kindOf(value),
        size: value.isFile() ? value.size.toString() : undefined,
        mtimeNs: value.mtimeNs.toString(),
        mtimeMs: Number(value.mtimeMs),
        birthtimeMs: Number(value.birthtimeMs),
        mode: Number(value.mode),
        owner: Number(value.uid),
        group: Number(value.gid),
        // Include birth time where available because a replacement can immediately reuse the same
        // device and inode.
        objectKey: `${value.dev.toString()}:${value.ino.toString()}:${value.birthtimeNs.toString()}`,
      };
    } catch (error) {
      if (isMissingPathError(error)) return null;
      throw error;
    }
  },
  readText: (path) => readFile(path, "utf8"),
  readRegularText: readRegularFile,
  readBytes: (path) => readFile(path),
  async *readByteChunks(path) {
    const stream = createReadStream(path);
    const closed = new Promise<void>((resolve) => stream.once("close", resolve));
    try {
      yield* stream;
    } finally {
      // The file closes a moment after `destroy()`. Wait for it, because Windows won't replace a
      // file that's still open.
      stream.destroy();
      await closed;
    }
  },
  writeText: (path, content) => writeFile(path, content, "utf8"),
  appendText: appendRegularFile,
  writeTextExclusive: (path, content, mode?: number) =>
    writeFile(path, content, { encoding: "utf8", flag: "wx", mode: mode ?? 0o666 }).then(
      () => undefined,
    ),
  writeBytesExclusive: (path, content) =>
    writeFile(path, content, { flag: "wx" }).then(() => undefined),
  copyFileExclusive: (source, target) =>
    copyFile(source, target, constants.COPYFILE_EXCL).then(() => undefined),
  linkExclusive: link,
  mkdir: (path) => mkdir(path, { recursive: true }).then(() => undefined),
  mkdirExclusive: (path) => mkdir(path).then(() => undefined),
  readdir,
  async readEntries(path) {
    const entries: FileSystemName[] = [];
    for (const found of await readdir(path, { withFileTypes: true })) {
      let kind = kindOf(found);
      // Some file systems omit the kind, so `other` can still be a file or folder.
      if (kind === "other")
        kind = (await nodeFileSystem.stat(join(path, found.name)))?.kind ?? kind;
      entries.push({ name: found.name, kind });
    }
    return entries;
  },
  realpath: (path) => realpath(path),
  rename,
  remove: (path) => removeTree(path),
  removeFile: unlink,
  removeDirectory: rmdir,
  chmod,
  chown,
  async syncFile(path) {
    // Opened for writing, since Windows flushes only a file opened that way.
    const handle = await open(path, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  async syncFolder(path) {
    if (process.platform === "win32") return;
    const handle = await open(path, "r");
    try {
      await handle.sync();
    } catch (error) {
      if (!CANNOT_SYNC_FOLDER.has(fileErrorCode(error))) throw error;
    } finally {
      await handle.close();
    }
  },
  async isWritable(path) {
    try {
      await access(path, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
} satisfies FileSystem;

/**
 * A missing path counts as removed. If the recursive remove fails, remove items one at a time to
 * get the real error: macOS hides a child's EACCES behind the parent's ENOTEMPTY.
 */
export async function removeTree(
  path: string,
  removeAll: (path: string) => Promise<void> = (at) => rm(at, { force: true, recursive: true }),
): Promise<void> {
  try {
    await removeAll(path);
  } catch {
    await removeOneByOne(path);
  }
}

async function removeOneByOne(path: string): Promise<void> {
  const entry = await lstat(path).catch((error: unknown) => {
    if (fileErrorCode(error) === "ENOENT") return null;
    throw error;
  });
  if (entry === null) return;
  if (entry.isDirectory()) {
    for (const name of await readdir(path)) await removeOneByOne(join(path, name));
    await rmdir(path).catch(ignoreMissing);
  } else {
    await unlink(path).catch(ignoreMissing);
  }
}

function ignoreMissing(error: unknown): void {
  if (fileErrorCode(error) !== "ENOENT") throw error;
}
