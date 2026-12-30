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

type NamedPath = {
  path: string;
  /** The enclosing repository's path for a nested worktree, otherwise null. */
  repository: string | null;
};

/** Start with folder names. Add parent folders to matching names until they're unique. */
function uniqueNames(paths: readonly NamedPath[]): string[] {
  const lengths = new Map<string, number>();
  const endOf = (path: string) =>
    path
      .split(sep)
      .slice(-(lengths.get(path) ?? 1))
      .join("/");
  const nameOf = ({ path, repository }: NamedPath) =>
    repository === null
      ? endOf(path)
      : `${endOf(repository)}/${relative(repository, path).split(sep).join("/")}`;
  while (true) {
    const matching = [...Map.groupBy(paths, nameOf).values()].filter(({ length }) => length > 1);
    if (matching.length === 0) return paths.map(nameOf);
    const longer = matching.flatMap((group) => {
      // Keep the nested worktree's name when another path can get a longer one.
      const others = group.filter(({ repository }) => repository === null);
      return (others.length > 0 ? others : group).map(({ path, repository }) => repository ?? path);
    });
    for (const path of new Set(longer)) lengths.set(path, (lengths.get(path) ?? 1) + 1);
  }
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

  const groups = await Promise.all(
    repositories.map(async ({ path, worktrees }) => {
      const nestPath = path === null ? undefined : nestPaths.get(await canonicalGitPath(path));
      const around = nestPath ?? path;
      return {
        repository: nestPath === undefined ? path : null,
        worktrees: await Promise.all(
          worktrees.map(async (worktree) => ({
            path: worktree,
            real: await canonicalGitPath(worktree),
            repository: around !== null && isPathInside(around, worktree) ? around : null,
          })),
        ),
      };
    }),
  );

  // A Nest listed twice would never get a unique name.
  const roots: (Omit<Root, "name"> & NamedPath)[] = [...nestPaths.values()].map((path) => ({
    kind: "nest",
    path,
    repository: null,
  }));
  // Count each real path once. A Nest or repository takes precedence over a worktree.
  const listed = new Set(nestPaths.keys());
  for (const { path } of repositories) if (path !== null) listed.add(await canonicalGitPath(path));
  // A copy can list the same worktree. Prefer the repository that contains it.
  const nested = new Set(
    groups.flatMap(({ worktrees }) =>
      worktrees.flatMap(({ real, repository }) => (repository === null ? [] : [real])),
    ),
  );
  for (const { repository: path, worktrees } of groups) {
    if (path !== null) roots.push({ kind: "repository", path, repository: null });
    for (const { path: worktree, real, repository } of worktrees) {
      if (listed.has(real) || (repository === null && nested.has(real))) continue;
      listed.add(real);
      roots.push({ kind: "worktree", path: worktree, repository });
    }
  }

  const names = uniqueNames(roots);
  return roots.map(({ kind, path }, index) => ({ name: names[index] ?? path, kind, path }));
}
