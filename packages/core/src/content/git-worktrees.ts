import { execFile } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { limiter } from "./catalog-parallel-read.js";
import {
  canonicalGitPath,
  hasGitMarker,
  isolatedGitCommand,
  nearestGitMarker,
} from "./git-repository.js";
import { isPathInside } from "./transfer-path.js";

const SEARCH_DEPTH = 3;
const GIT_CONCURRENCY = 8;
const GIT_TIMEOUT_MS = 10_000;

export type RepositoryWithWorktrees = {
  /** Null for bare repositories, which can have linked worktrees but no main worktree. */
  path: string | null;
  worktrees: string[];
};

/** Never looks inside a repository or follows a symlink. Skips folders it can't read. */
async function repositoriesIn(folder: string, depth = SEARCH_DEPTH): Promise<string[]> {
  const entries = await nodeFileSystem.readEntries(folder).catch(() => []);
  const names = entries.flatMap(({ name, kind }) => (kind === "directory" ? [name] : [])).sort();
  const found: string[] = [];
  for (const name of names) {
    const path = join(folder, name);
    if (await hasGitMarker(path).catch(() => false)) found.push(path);
    else if (depth > 1) found.push(...(await repositoriesIn(path, depth - 1)));
  }
  return found;
}

/** Git lists the repository first. If Git fails or times out, return an empty list. */
async function gitWorktreePaths(repository: string, timeout: number): Promise<string[]> {
  const { args, env } = isolatedGitCommand(repository, ["worktree", "list", "--porcelain"]);
  // If `.git` is broken, keep Git from listing a parent repository's worktrees.
  const options = { env: { ...env, GIT_CEILING_DIRECTORIES: dirname(repository) } };
  const { stdout } = await promisify(execFile)("git", args, {
    ...options,
    timeout,
    windowsHide: true,
    maxBuffer: Infinity,
  }).catch(() => ({ stdout: "" }));
  return stdout
    .split(/\r?\n/)
    .flatMap((line) => (line.startsWith("worktree ") ? [line.slice("worktree ".length)] : []));
}

/**
 * Finds repositories up to three levels under `folder` and the one containing `startFolder`.
 * Includes their worktrees wherever they are.
 */
export async function findRepositories(
  folder: string | null,
  startFolder: string,
  gitTimeoutMs = GIT_TIMEOUT_MS,
): Promise<RepositoryWithWorktrees[]> {
  const found = folder === null ? [] : await repositoriesIn(folder);
  const started = await nearestGitMarker(await canonicalGitPath(startFolder));
  if (started !== null) found.push(started);

  // Git returns real paths. Keep the original path so a linked Home still uses the link.
  const shownPaths = new Map<string, string>();
  for (const path of found) {
    const real = await canonicalGitPath(path);
    if (!shownPaths.has(real)) shownPaths.set(real, path);
  }

  const run = limiter(GIT_CONCURRENCY);
  const groups = await Promise.all(
    [...shownPaths.keys()].map((real) =>
      run(async () => {
        const listed = await Promise.all(
          (await gitWorktreePaths(real, gitTimeoutMs)).map(canonicalGitPath),
        );
        const [first, ...linked] = listed;
        // Git can list a different path first for submodules and separate Git directories.
        const main = first !== undefined && linked.includes(real) ? first : real;
        return { main, linked };
      }),
    ),
  );

  const repositories = new Map<string, RepositoryWithWorktrees>();
  for (const { main, linked } of groups) {
    if (repositories.has(main)) continue;
    const path = (await hasGitMarker(main).catch(() => false))
      ? (shownPaths.get(main) ?? main)
      : null;
    const worktrees: string[] = [];
    for (const real of linked) {
      // Git can still list a worktree after its folder is gone.
      if (!(await hasGitMarker(real).catch(() => false))) continue;
      const inside = path !== null && isPathInside(main, real);
      worktrees.push(inside ? join(path, relative(main, real)) : (shownPaths.get(real) ?? real));
    }
    repositories.set(main, { path, worktrees });
  }
  return [...repositories.values()];
}
