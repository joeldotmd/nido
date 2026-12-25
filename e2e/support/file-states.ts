import { lstat, readdir } from "node:fs/promises";
import { join, sep } from "node:path";

/**
 * A snapshot of `root` to compare with a later one: each file's and symlink's size and modified
 * time in nanoseconds, by relative path. Folders are keyed with a trailing `/` and have no times,
 * which change whenever a file inside does. Paths `skip` returns true for are left out.
 */
export async function fileStates(
  root: string,
  skip: (path: string) => boolean = () => false,
): Promise<Map<string, string>> {
  const states = new Map<string, string>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const file = join(entry.parentPath, entry.name)
      .slice(root.length + 1)
      .split(sep)
      .join("/");
    const path = entry.isDirectory() ? `${file}/` : file;
    if (skip(path)) continue;
    if (entry.isDirectory()) {
      states.set(path, "folder");
      continue;
    }
    const { size, mtimeNs } = await lstat(join(root, path), { bigint: true });
    states.set(path, `${size} ${mtimeNs}`);
  }
  return states;
}
