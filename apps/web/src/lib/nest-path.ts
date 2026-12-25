/** The folder an item is in, as a Nest path; "." for the Nest top. */
export function parentPath(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "." : path.slice(0, slash);
}

/** An item's name: the last part of its Nest path. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}
