import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileErrorCode } from "./file-errors.js";

/** What a folder holds, at any depth. */
export type FolderTally = {
  /** How many files and folders. */
  items: number;
  /** The sum of the sizes of the files, in bytes. */
  size: number;
};

/** Null for something another program removed while the walk ran; any other error throws. */
function gone(error: unknown): null {
  if (fileErrorCode(error) === "ENOENT") return null;
  throw error;
}

/**
 * Count recursively without following symlinks. Skip vanished entries and treat missing folders as
 * empty.
 */
export async function tallyFolder(folder: string): Promise<FolderTally> {
  const tally: FolderTally = { items: 0, size: 0 };
  const children = (await readdir(folder, { withFileTypes: true }).catch(gone)) ?? [];
  for (const child of children) {
    tally.items += 1;
    const path = join(folder, child.name);
    if (child.isDirectory()) {
      const inside = await tallyFolder(path);
      tally.items += inside.items;
      tally.size += inside.size;
    } else if (child.isFile()) {
      tally.size += (await lstat(path).catch(gone))?.size ?? 0;
    }
  }
  return tally;
}
