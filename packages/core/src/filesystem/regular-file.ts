import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { fileErrorCode } from "./file-errors.js";
import type { FileSystem } from "./filesystem.js";

/**
 * Nido's records sit in folders other accounts may write. Refuse anything but a regular file
 * there, so a planted symlink can't make Nido read or write another file with its own rights.
 */
export class NotRegularFileError extends Error {
  constructor(readonly path: string) {
    super(
      `Unable to use \`${path}\`: it isn't a regular file. Nido never reads or writes its records through a symlink.`,
    );
    this.name = "NotRegularFileError";
  }
}

// Windows lacks O_NOFOLLOW, so callers check for symlinks before opening. O_NONBLOCK avoids
// hanging on a FIFO.
const NO_FOLLOW = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

async function openRegularFile(path: string, flags: number): Promise<FileHandle> {
  let handle: FileHandle;
  try {
    handle = await open(path, flags | NO_FOLLOW, 0o666);
  } catch (error) {
    // What O_NOFOLLOW gives for a symlink at the path.
    if (fileErrorCode(error) === "ELOOP") throw new NotRegularFileError(path);
    throw error;
  }
  try {
    if (!(await handle.stat()).isFile()) throw new NotRegularFileError(path);
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Appends to the regular file at `path`, creating it when nothing is there. */
export async function appendRegularFile(path: string, content: string): Promise<void> {
  const handle = await openRegularFile(
    path,
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT,
  );
  try {
    await handle.appendFile(content, "utf8");
  } finally {
    await handle.close();
  }
}

/** Reads the regular file at `path` as UTF-8. */
export async function readRegularFile(path: string): Promise<string> {
  const handle = await openRegularFile(path, constants.O_RDONLY);
  try {
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

/** Returns the initial file size and the number of bytes read without keeping the contents. */
export async function measureRegularFile(path: string): Promise<{ size: number; read: number }> {
  const handle = await openRegularFile(path, constants.O_RDONLY);
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let read = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) return { size, read };
      read += bytesRead;
    }
  } finally {
    await handle.close();
  }
}

export type RecordFileSystem = Pick<FileSystem, "stat" | "readText"> &
  Pick<Partial<FileSystem>, "readRegularText">;

/**
 * Returns null when nothing is at `path`. The check before reading is all that protects Windows,
 * or a file system without `readRegularText`. Elsewhere the open also refuses a symlink planted
 * after the check.
 */
export async function readRecordText(fs: RecordFileSystem, path: string): Promise<string | null> {
  const entry = await fs.stat(path);
  if (!entry) return null;
  if (entry.kind !== "file") throw new NotRegularFileError(path);
  return fs.readRegularText ? fs.readRegularText(path) : fs.readText(path);
}
