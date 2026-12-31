/** The folder an item is in, as a Nest path; "." for the Nest top. */
export function parentPath(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "." : path.slice(0, slash);
}

/** An item's name: the last part of its Nest path. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Matches the folder itself and its descendants by whole path segments. */
export function isAtOrInside(path: string, folder: string): boolean {
  return folder === "." || path === folder || path.startsWith(`${folder}/`);
}

/**
 * Reject the item itself, its current folder, and its descendants as drop destinations. This check
 * controls drag feedback. Core validates the move.
 */
export function canDropInto(item: string, folder: string): boolean {
  return folder !== parentPath(item) && !isAtOrInside(folder, item);
}
