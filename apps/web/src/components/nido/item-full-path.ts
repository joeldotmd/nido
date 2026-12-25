/**
 * The full path on disk of the item at `path` (`/`-separated, inside the Nest, `.` for its top) in
 * the Nest whose folder is `rootPath`, written with the separator the server's own path uses: `/`
 * for a path that starts with one, else `\`, as on Windows.
 */
export function itemFullPath(rootPath: string, path: string): string {
  if (path === ".") return rootPath;
  const separator = rootPath.startsWith("/") ? "/" : "\\";
  const root = rootPath.endsWith(separator) ? rootPath.slice(0, -1) : rootPath;
  return [root, ...path.split("/")].join(separator);
}
