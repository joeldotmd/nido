import { chmod, lstat, mkdir } from "node:fs/promises";
import type { Stats } from "node:fs";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { systemAccountName, VersioningError } from "./versioning-errors.js";

export const PRIVATE_FOLDER = 0o700;
/** Others can read, never write. */
export const READABLE_FOLDER = 0o755;
export const READABLE_FILE = 0o644;

/**
 * Reject files and folders owned by another account before setting permissions. The owner
 * can change both content and permissions at any time, and Git can run programs named in
 * `config`. On Windows, files and folders keep the permissions they inherit from the Home.
 */
async function setOwnAccess(path: string, found: Stats, mode: number): Promise<void> {
  const account = process.getuid?.();
  if (process.platform === "win32" || account === undefined) return;
  if (found.uid !== account) {
    throw new VersioningError("write-denied", {
      path,
      detail: `it belongs to account ${found.uid}`,
      account: systemAccountName(),
    });
  }
  if ((found.mode & 0o777) !== mode) await chmod(path, mode);
}

/**
 * Makes one folder, or sets the permissions of an existing one. `mode` goes to `mkdir` too: with
 * an inherited access list, other accounts could otherwise write in the folder until `chmod` runs.
 */
export async function ensureOwnFolder(path: string, mode: number): Promise<void> {
  try {
    await mkdir(path, { mode });
  } catch (error) {
    if (fileErrorCode(error) !== "EEXIST") throw error;
  }
  const found = await lstat(path);
  if (!found.isDirectory()) throw new VersioningError("folder-invalid", { path });
  await setOwnAccess(path, found, mode);
}

/** Lets others read an existing file and only this account write it. */
export async function ensureOwnFile(path: string): Promise<void> {
  await setOwnAccess(path, await lstat(path), READABLE_FILE);
}

/** Replaces the file unless it already has this text. No other account can write it at any time. */
export async function ensureOwnText(path: string, text: string): Promise<void> {
  const current = await nodeFileSystem.stat(path);
  if (current?.kind === "file") {
    await ensureOwnFile(path);
    if ((await nodeFileSystem.readText(path)) === text) return;
  }
  await writeTextAtomic(nodeFileSystem, path, text, {
    tempMode: READABLE_FILE,
    // Restore read permissions the umask may have removed.
    prepareTemp: (temp) => chmod(temp, READABLE_FILE),
  });
}
