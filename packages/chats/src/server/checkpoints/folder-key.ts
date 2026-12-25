import { createHash } from "node:crypto";

/**
 * The name of a folder's checkpoint database. A folder in a Nest uses its item ID, so moves and
 * renames keep its checkpoints. Any other folder uses a hash of its real path, so renaming it
 * starts with no checkpoints. The database's `folder.json` keeps the path, so a person can tell
 * which is which.
 */
export function checkpointFolderKey(realPath: string, itemId: string | undefined): string {
  if (itemId !== undefined) return itemId;
  return `path-${createHash("sha256").update(realPath).digest("hex").slice(0, 32)}`;
}
