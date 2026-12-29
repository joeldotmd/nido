import { join } from "node:path";
import { isPermissionError } from "../filesystem/file-errors.js";
import {
  gitRelativePath,
  hasGitMarker,
  isGitIgnored,
  type GitRepositoryService,
} from "./git-repository.js";

/**
 * Tells whether a Nest-relative path is Git-ignored by the repository it's in: the one Git finds
 * from the innermost of `repositories` (Nest-relative folders with a `.git`) that holds it, else
 * the one around the Nest. A `.git` Git doesn't take for a repository, such as an empty one, has
 * no rules of its own. Asks Git once per repository, and only for repositories a path is asked about.
 *
 * With no repository around the Nest, its own `.gitignore` files decide. `hasGitignore` tells
 * whether it has any outside `repositories`, so a Nest with none never asks Git for ignored files.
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
    if (!hasGitignore() || (await hasGitMarker(root))) return new Set();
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
