import { sep } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";

/**
 * Mode 000 denies all access, and 444 allows listing names without opening or inspecting
 * entries. Mode 311 allows opening a known name without listing the folder.
 */
export const UNREADABLE_MODES = [0o000, 0o444, 0o311] as const;

/**
 * Whether `chmod` can deny this account access to a folder. Windows lacks these modes, and root
 * can bypass them.
 */
export const canLockFolders = process.platform !== "win32" && process.getuid?.() !== 0;

/**
 * Simulate folder permissions set by `mode`, an unreadable file, or both on top of Node's file
 * system. Denied calls throw with `code` even on Windows or when running as root.
 */
export function withUnreadable(
  paths: { folder?: string; mode?: (typeof UNREADABLE_MODES)[number]; file?: string },
  code = "EACCES",
): Omit<typeof nodeFileSystem, "readdir"> & Pick<FileSystem, "readdir"> {
  const { folder, mode = 0o000, file } = paths;
  const refuse = (call: string, path: string) => {
    throw Object.assign(new Error(`${code}: permission denied, ${call} '${path}'`), { code });
  };
  const checkInside = (call: string, path: string) => {
    if (folder && mode !== 0o311 && path.startsWith(folder + sep)) refuse(call, path);
  };
  const checkRead = (path: string) => {
    checkInside("open", path);
    if (path === file) refuse("open", path);
  };
  return {
    ...nodeFileSystem,
    async stat(path) {
      checkInside("lstat", path);
      return nodeFileSystem.stat(path);
    },
    async describe(path) {
      checkInside("lstat", path);
      return nodeFileSystem.describe(path);
    },
    async readText(path) {
      checkRead(path);
      return nodeFileSystem.readText(path);
    },
    async *readByteChunks(path) {
      checkRead(path);
      yield* nodeFileSystem.readByteChunks(path);
    },
    async readdir(path) {
      checkInside("scandir", path);
      if (path === folder && mode !== 0o444) refuse("scandir", path);
      return nodeFileSystem.readdir(path);
    },
    async readEntries(path) {
      checkInside("scandir", path);
      if (path === folder && mode !== 0o444) refuse("scandir", path);
      return nodeFileSystem.readEntries(path);
    },
  };
}
