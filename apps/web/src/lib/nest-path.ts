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
 * Reject the item itself and its descendants as drop destinations. Its current folder accepts only a
 * copy. This check controls drag feedback. Core validates the move or copy.
 */
export function canDropInto(item: string, folder: string, copy = false): boolean {
  return (copy || folder !== parentPath(item)) && !isAtOrInside(folder, item);
}

/**
 * Reject the whole drop if the destination is a selected folder or lies inside one. A move needs at
 * least one item from another folder. A copy can include items already here.
 */
export function canDropAllInto(items: readonly string[], folder: string, copy = false): boolean {
  return (
    items.every((item) => canDropInto(item, folder, true)) &&
    items.some((item) => canDropInto(item, folder, copy))
  );
}
