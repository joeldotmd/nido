import { dirname, join, posix } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isGitName, isInternalPath, isNidoName } from "../filesystem/nest-exclusions.js";
import { readInOrder } from "./entry-reads.js";
import { hasGitMarker, nearestGitMarker, type GitRepositoryService } from "./git-repository.js";

export type GitignoreFiles = {
  /** Skip internal paths. Check for `.git` in `folder` and all its parents, even above `top`. */
  applyIn(folder: string): Promise<boolean>;
  /** Whether there's a `.gitignore` in `folder`, above it, or in one of the named `subfolders`. */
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
 * Applies `.gitignore` files under `top` when `top` is outside a repository. Folder paths are
 * relative to `top`. Create a new instance for each listing or traversal because it caches results.
 *
 * Wait until we find a `.gitignore` to avoid starting Git for lists without one. Check direct
 * subfolders too, since a `.gitignore` can make Git report its entire folder as ignored.
 */
export function gitignoreFiles(
  top: string,
  git: GitRepositoryService,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): GitignoreFiles {
  const markers = new Map<string, Promise<boolean>>();
  const rules = new Map<string, Promise<boolean>>();
  let markerAboveTop: Promise<boolean> | undefined;
  let ignored: Promise<ReadonlySet<string>> | undefined;

  function once(
    answers: Map<string, Promise<boolean>>,
    folder: string,
    check: () => Promise<boolean>,
  ): Promise<boolean> {
    let answer = answers.get(folder);
    if (!answer) {
      // If we can't read a folder, Git can't read its rules either.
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

  const hasMarkerAboveTop = async () =>
    (await nearestGitMarker(dirname(await git.canonicalPath(top)), fs)) !== null;

  // If Git rejects a `.git` (for example, because another account owns it), we can't tell which
  // files Git tracks. Mark nothing inside as Git-ignored.
  const applyIn = async (folder: string) =>
    !isInternalPath(folder) &&
    !(await Promise.all(folderAndParents(folder).map(hasMarker))).includes(true) &&
    !(await (markerAboveTop ??= hasMarkerAboveTop()));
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
