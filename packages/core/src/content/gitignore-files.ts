import { join, posix } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isGitName, isInternalPath, isNidoName } from "../filesystem/nest-exclusions.js";
import { readInOrder } from "./entry-reads.js";
import { hasGitMarker, type GitRepositoryService } from "./git-repository.js";

export type GitignoreFiles = {
  /** Whether `folder` has no `.git` in it or above it, up to the top folder. */
  applyIn(folder: string): Promise<boolean>;
  /** Whether there's a `.gitignore` in `folder`, above it or in one of the named `subfolders`. */
  foundFor(folder: string, subfolders: readonly string[]): Promise<boolean>;
  /** Asks Git, once, which paths under the top folder are ignored. Folder names end with `/`. */
  ignored(): Promise<ReadonlySet<string>>;
  /** The ignored paths that matter for `folder` and its entries, starting Git only if needed. */
  ignoredIn(folder: string, subfolders: readonly string[]): Promise<ReadonlySet<string>>;
};

const NOTHING: ReadonlySet<string> = new Set();

function folderAndParents(folder: string): string[] {
  if (folder === ".") return ["."];
  return [...folderAndParents(posix.dirname(folder)), folder];
}

/**
 * Follows the `.gitignore` files under `top` when no repository holds it. Folders are relative to
 * `top`. Create one per listing or traversal, since it keeps what it finds.
 *
 * Starts Git only after finding a `.gitignore`, so lists without one stay fast. Subfolders count
 * because a subfolder's own `.gitignore` can ignore that whole subfolder.
 */
export function gitignoreFiles(
  top: string,
  git: GitRepositoryService,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): GitignoreFiles {
  const markers = new Map<string, Promise<boolean>>();
  const rules = new Map<string, Promise<boolean>>();
  let ignored: Promise<ReadonlySet<string>> | undefined;

  function once(
    answers: Map<string, Promise<boolean>>,
    folder: string,
    check: () => Promise<boolean>,
  ): Promise<boolean> {
    let answer = answers.get(folder);
    if (!answer) {
      // Git can't read rules in a folder we can't read either.
      answer = check().catch(() => false);
      answers.set(folder, answer);
    }
    return answer;
  }
  const hasMarker = (folder: string) =>
    once(markers, folder, () => hasGitMarker(join(top, folder), fs));
  // A repository's `.gitignore` applies only inside it.
  const hasRules = (folder: string) =>
    once(rules, folder, async () => {
      const file = await fs.stat(join(top, folder, ".gitignore"));
      return file?.kind === "file" && !(await hasMarker(folder));
    });

  // Git refused this `.git`, perhaps because another account owns it. We can't tell which files it
  // tracks, so nothing in there counts as ignored.
  const applyIn = async (folder: string) =>
    !isInternalPath(folder) &&
    !(await Promise.all(folderAndParents(folder).map(hasMarker))).includes(true);
  const foundFor = async (folder: string, subfolders: readonly string[]) => {
    const children = subfolders
      .filter((name) => !isGitName(name) && !isNidoName(name))
      .map((name) => posix.join(folder, name));
    const found = await readInOrder(top, [...folderAndParents(folder), ...children], hasRules);
    return found.includes(true);
  };
  const readIgnored = () => (ignored ??= git.ignoredPathsWithoutRepository(top));

  return {
    applyIn,
    foundFor,
    ignored: readIgnored,
    async ignoredIn(folder, subfolders) {
      if (isInternalPath(folder)) return NOTHING;
      if (!ignored && !(await foundFor(folder, subfolders))) return NOTHING;
      return (await applyIn(folder)) ? readIgnored() : NOTHING;
    },
  };
}
