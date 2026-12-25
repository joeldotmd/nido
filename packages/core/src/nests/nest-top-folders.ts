import { join } from "node:path";
import type { FileSystem } from "../filesystem/filesystem.js";

export const NEST_TOP_FOLDER_NAMES = ["inbox", "archive"] as const;
export type NestTopFolderName = (typeof NEST_TOP_FOLDER_NAMES)[number];

export type NestTopFolderProblem =
  /** An entry with the name, in some capitals, that isn't a folder: a file or a symlink. */
  | { kind: "not-a-folder"; name: string }
  /** Two folders whose names differ only in capitals, which Windows and macOS can't hold. */
  | { kind: "names-differ-in-capitals"; names: string[] };

export type NestTopFolders = {
  /** The name of each folder as it is on disk, such as `Archive`, or null when there's none. */
  folders: Record<NestTopFolderName, string | null>;
  problems: NestTopFolderProblem[];
};

/**
 * Match inbox and archive case-insensitively even on case-sensitive systems to avoid creating
 * duplicates.
 */
export async function findNestTopFolders(
  folder: string,
  fs: Pick<FileSystem, "stat" | "readdir">,
): Promise<NestTopFolders> {
  const names = (await fs.readdir(folder)).sort();
  const folders: NestTopFolders["folders"] = { inbox: null, archive: null };
  const problems: NestTopFolderProblem[] = [];
  for (const wanted of NEST_TOP_FOLDER_NAMES) {
    const found = names.filter((name) => name.toLowerCase() === wanted);
    let allFolders = true;
    for (const name of found) {
      if ((await fs.stat(join(folder, name)))?.kind === "directory") continue;
      allFolders = false;
      problems.push({ kind: "not-a-folder", name });
    }
    if (found.length > 1) problems.push({ kind: "names-differ-in-capitals", names: found });
    else if (found.length === 1 && allFolders) folders[wanted] = found[0]!;
  }
  return { folders, problems };
}
