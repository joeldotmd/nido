/** Finds a link or file that took the place of a folder for saved versions. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { historyFolders, nestHistoryPaths, versioningRoot } from "./versioning-paths.js";

type ReplacedFolder = { path: string; found: "link" | "file" };

/** The outermost one, or null when this account sees none. */
export async function findReplacedFolder(
  homePath: string,
  nestId: string,
): Promise<ReplacedFolder | null> {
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
  return firstReplaced(folders);
}

/** Without this folder, the monitor saves but can't tell anyone. */
export function findReplacedStatusFolder(homePath: string): Promise<ReplacedFolder | null> {
  return firstReplaced([join(versioningRoot(homePath), "status")]);
}

async function firstReplaced(
  folders: readonly (string | undefined)[],
): Promise<ReplacedFolder | null> {
  for (const path of folders) {
    const details = path && (await lstat(path).catch(() => null));
    if (details && !details.isDirectory()) {
      return { path, found: details.isSymbolicLink() ? "link" : "file" };
    }
  }
  return null;
}
