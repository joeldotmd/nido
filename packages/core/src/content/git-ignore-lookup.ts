import { join } from "node:path";
import { isPermissionError } from "../filesystem/file-errors.js";
import {
  gitRelativePath,
  isGitIgnored,
  nearestGitMarker,
  type GitRepositoryService,
} from "./git-repository.js";

/**
 * Checks whether Git ignores a Nest-relative path. Each entry in `repositories` is a folder
 * relative to the Nest that contains a `.git`. Git looks for a repository from the innermost
 * such folder containing the path, or from the Nest root if none contains it. An empty or
 * unrecognized `.git` has no rules of its own.
 *
 * Requests ignored paths once per repository, only when a lookup needs them. If no repository
 * surrounds the Nest, `hasGitignore` checks for a `.gitignore` outside the listed repositories.
 * Only then do we ask Git to apply the Nest's ignore rules.
 */
export function gitIgnoreLookup(
  nestRoot: string,
  repositories: string[],
  git: GitRepositoryService,
  hasGitignore: () => boolean,
): (path: string) => Promise<boolean> {
  const canonicalRoot = git.canonicalPath(nestRoot);
  let outer: Promise<string | null> | undefined;
  const found = new Map<string, Promise<string | null>>();
  const snapshots = new Map<string, Promise<Set<string>>>();
  let ownRules: Promise<Set<string>> | undefined;
  const innermostFirst = [...repositories].sort((a, b) => b.length - a.length);

  const readOwnRules = async (root: string): Promise<Set<string>> => {
    // If Git rejected a repository in or above the Nest, we can't tell which files it tracks.
    if (!hasGitignore() || (await nearestGitMarker(root)) !== null) return new Set();
    return git.ignoredPathsWithoutRepository(root);
  };

  return async (path) => {
    const root = await canonicalRoot;
    const inner = innermostFirst.find((repository) => path.startsWith(`${repository}/`));
    let repositoryRoot: string | null;
    if (inner === undefined) {
      outer ??= git.findRepositoryRoot(root);
      repositoryRoot = await outer;
    } else {
      let innerRoot = found.get(inner);
      if (!innerRoot) {
        // We can't ask a repository inside an unreadable folder for its ignore rules. Listings
        // already omit its contents.
        innerRoot = git.findRepositoryRoot(join(root, inner)).catch((error: unknown) => {
          if (isPermissionError(error)) return null;
          throw error;
        });
        found.set(inner, innerRoot);
      }
      repositoryRoot = await innerRoot;
    }
    if (!repositoryRoot) {
      if (inner !== undefined) return false;
      ownRules ??= readOwnRules(root);
      return isGitIgnored(await ownRules, path);
    }
    let snapshot = snapshots.get(repositoryRoot);
    if (!snapshot) {
      snapshot = git.ignoredPathSnapshot(repositoryRoot);
      snapshots.set(repositoryRoot, snapshot);
    }
    return isGitIgnored(await snapshot, gitRelativePath(repositoryRoot, join(root, path)));
  };
}
