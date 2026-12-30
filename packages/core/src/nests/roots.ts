import { join, relative, sep } from "node:path";
import { loadRegisteredNests } from "../content/catalog-home.js";
import { canonicalGitPath } from "../content/git-repository.js";
import { findRepositories } from "../content/git-worktrees.js";
import { isPathInside } from "../content/transfer-path.js";

export type Root = {
  /** Unique in the list. */
  name: string;
  kind: "nest" | "repository" | "worktree";
  path: string;
};

/** Start with folder names. Add parent folders to matching names until they're unique. */
function shortestNames(paths: readonly string[]): Map<string, string> {
  const names = new Map<string, string>();
  const name = (sharing: readonly string[], length: number) => {
    const byName = Map.groupBy(sharing, (path) => path.split(sep).slice(-length).join("/"));
    for (const [shared, group] of byName) {
      const [only] = group;
      if (group.length === 1 && only !== undefined) names.set(only, shared);
      else name(group, length + 1);
    }
  };
  name([...new Set(paths)], 1);
  return names;
}

/**
 * Lists the Home's Nests, repositories under `repos`, and their worktrees.
 * Includes the repository containing `startFolder` and its worktrees even without a Home.
 * The list helps locate files. It doesn't restrict access.
 */
export async function listRoots(homePath: string | null, startFolder: string): Promise<Root[]> {
  const nests = homePath === null ? [] : await loadRegisteredNests(homePath);
  const nestPaths = new Map<string, string>();
  for (const { rootPath } of nests) nestPaths.set(await canonicalGitPath(rootPath), rootPath);
  const repositories = await findRepositories(homePath && join(homePath, "repos"), startFolder);

  const roots: Omit<Root, "name">[] = nests.map(({ rootPath }) => ({
    kind: "nest",
    path: rootPath,
  }));
  /** Name nested worktrees relative to the repository, as in `shop/.worktrees/fix-cart`. */
  const repositoryAround = new Map<string, string>();
  for (const { path, worktrees } of repositories) {
    const nestPath = path === null ? undefined : nestPaths.get(await canonicalGitPath(path));
    if (path !== null && nestPath === undefined) roots.push({ kind: "repository", path });
    for (const worktree of worktrees) {
      roots.push({ kind: "worktree", path: worktree });
      const repository = nestPath ?? path;
      if (repository !== null && isPathInside(repository, worktree)) {
        repositoryAround.set(worktree, repository);
      }
    }
  }

  const names = shortestNames(
    roots.map(({ path }) => path).filter((path) => !repositoryAround.has(path)),
  );
  return roots.map(({ kind, path }) => {
    const repository = repositoryAround.get(path);
    if (repository === undefined) return { name: names.get(path) ?? path, kind, path };
    const inside = relative(repository, path).split(sep).join("/");
    return { name: `${names.get(repository) ?? repository}/${inside}`, kind, path };
  });
}
