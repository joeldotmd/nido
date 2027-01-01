/** Finds a link or file that took the place of a folder for saved versions. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { historyFolders, nestHistoryPaths, versioningRoot } from "./versioning-paths.js";

/** The outermost one, or null when this account sees none. */
export async function findReplacedFolder(
  homePath: string,
  nestId: string,
): Promise<{ path: string; found: "link" | "file" } | null> {
  const { nests, home } = historyFolders(homePath);
  const { main, deviceOnly, lock } = nestHistoryPaths(homePath, nestId);
  const root = versioningRoot(homePath);
  const histories = [main.gitDir, deviceOnly.gitDir];
  const folders = [
    root,
    join(root, "status"),
    nests,
    home,
    lock.stateDir,
    ...histories,
    ...histories.map((gitDir) => join(gitDir, "info")),
  ];
  for (const path of folders) {
    const details = path && (await lstat(path).catch(() => null));
    if (details && !details.isDirectory()) {
      return { path, found: details.isSymbolicLink() ? "link" : "file" };
    }
  }
  return null;
}
