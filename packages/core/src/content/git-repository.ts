import { dirname, join, relative, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { SAFE_GIT_CONFIG_ARGS, safeGitVariables } from "../git/git-environment.js";
import { withEmptyGitFolder } from "./empty-git-folder.js";

export interface GitRepositoryService {
  findRepositoryRoot(path: string): Promise<string | null>;
  ignoredPathSnapshot(repositoryRoot: string): Promise<Set<string>>;
  /**
   * Applies the `.gitignore` files under `folder` when it's outside a repository.
   * Returns an empty set if Git is missing or fails so lists still work.
   */
  ignoredPathsWithoutRepository(folder: string): Promise<Set<string>>;
  canonicalPath(path: string): Promise<string>;
}

function normalizeGitPath(path: string): string {
  return path.split(sep).join("/");
}

/** A hook's environment can redirect Git to another repository or index. */
function withoutGitVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")),
  );
}

/**
 * Core uses these settings for every Git command in the user's repositories. Chats uses them
 * for checkpoints and sets its own `GIT_DIR`.
 *
 * Another account with write access could plant a program in `hooks/` or use `config` to run
 * one as whoever reads the Nest. Disabling hooks, fsmonitor and all fetches and dropping
 * inherited `GIT_*` variables reduces that risk. An untrusted repository can still be unsafe.
 *
 * Git still rejects repositories owned by another account unless the user trusts them.
 * Keep the user's Git config for their ignore rules. Core only reads, so it skips optional locks.
 */
export function isolatedGitCommand(
  directory: string,
  args: readonly string[],
): { args: string[]; env: NodeJS.ProcessEnv } {
  return {
    args: [...SAFE_GIT_CONFIG_ARGS, "-C", directory, ...args],
    env: { ...withoutGitVariables(process.env), ...safeGitVariables() },
  };
}

export async function canonicalGitPath(path: string): Promise<string> {
  try {
    return resolve(await realpath(path));
  } catch {
    return resolve(path);
  }
}

async function resolveGitTopLevel(path: string): Promise<string | null> {
  return new Promise((resolvePromise, reject) => {
    const command = isolatedGitCommand(path, ["rev-parse", "--show-toplevel"]);
    const child = spawn("git", command.args, {
      env: command.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        const root = Buffer.concat(stdout).toString("utf8").trim();
        if (!root) {
          resolvePromise(null);
          return;
        }
        void canonicalGitPath(root).then(resolvePromise, reject);
        return;
      }
      if (code === 128) {
        resolvePromise(null);
        return;
      }
      reject(
        new Error(
          `Git repository lookup failed (${code ?? "unknown"}): ${Buffer.concat(stderr).toString("utf8").trim()}`,
        ),
      );
    });
  });
}

/** Whether `path` has a `.git` folder or file, without asking Git. */
export async function hasGitMarker(
  path: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<boolean> {
  const marker = await fs.stat(join(path, ".git"));
  return marker?.kind === "directory" || marker?.kind === "file";
}

/**
 * Looks for a `.git` in `folder` and its parents without running Git. Returns the nearest
 * folder that contains one, or `null`. Resolve symlinks first so we check the same parents as Git.
 */
export async function nearestGitMarker(
  folder: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<string | null> {
  if (await hasGitMarker(folder, fs).catch(() => false)) return folder;
  const parent = dirname(folder);
  return parent === folder ? null : nearestGitMarker(parent, fs);
}

/**
 * The nearest folder above `path` and below the Nest top that holds a `.git`, or null. A `.git` at
 * the Nest top doesn't count. Checks the marker only and never runs Git.
 */
export async function repositoryRootBelowNest(
  nestRoot: string,
  path: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<string | null> {
  const segments = path === "." ? [] : path.split("/");
  for (let end = segments.length - 1; end > 0; end -= 1) {
    const folder = segments.slice(0, end).join("/");
    if (await hasGitMarker(join(nestRoot, folder), fs)) return folder;
  }
  return null;
}

export async function isGitRepositoryRoot(
  path: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<boolean> {
  return isRepositoryRootIn(nodeGitRepositoryService, path, fs);
}

/** Whether `path` is the top of a Git repository, by asking `git` for its repository root. */
export async function isRepositoryRootIn(
  git: GitRepositoryService,
  path: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<boolean> {
  if (!(await hasGitMarker(path, fs))) return false;
  const [topLevel, candidate] = await Promise.all([
    git.findRepositoryRoot(resolve(path)),
    git.canonicalPath(path),
  ]);
  return topLevel === candidate;
}

/**
 * Reuse root lookups within one listing or traversal only. Git processes are expensive on Windows,
 * but cached roots go stale.
 */
export function rememberRepositoryRoots(git: GitRepositoryService): GitRepositoryService {
  const roots = new Map<string, Promise<string | null>>();
  return {
    ...git,
    findRepositoryRoot: (path) => {
      const key = resolve(path);
      let root = roots.get(key);
      if (!root) {
        root = git.findRepositoryRoot(key);
        roots.set(key, root);
      }
      return root;
    },
  };
}

/** Without Git, use the nearest folder containing a `.git`, even if it's empty or invalid. */
export async function findGitRepositoryRoot(
  path: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<string | null> {
  let current = resolve(path);
  const target = await fs.stat(current);
  if (target && target.kind !== "directory") current = dirname(current);
  return resolveGitTopLevel(current).catch(async (error: unknown) => {
    if (fileErrorCode(error) !== "ENOENT") throw error;
    return nearestGitMarker(await canonicalGitPath(current), fs);
  });
}

/** Pass `gitArgs` to Git before the `ls-files` subcommand. */
async function readIgnoredPathSnapshot(
  folder: string,
  gitArgs: readonly string[] = [],
): Promise<Set<string>> {
  return new Promise((resolvePromise, reject) => {
    const command = isolatedGitCommand(folder, [
      ...gitArgs,
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory",
      "-z",
    ]);
    const child = spawn("git", command.args, {
      env: command.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `Git ignore snapshot failed (${code ?? "unknown"}): ${Buffer.concat(stderr).toString("utf8").trim()}`,
          ),
        );
        return;
      }

      const ignored = Buffer.concat(stdout)
        .toString("utf8")
        .split("\0")
        .filter(Boolean)
        .map((path) => normalizeGitPath(path));
      resolvePromise(new Set(ignored));
    });
  });
}

/** Without Git, mark nothing as ignored. Let other errors reach the caller. */
async function readIgnoredPathsInRepository(repositoryRoot: string): Promise<Set<string>> {
  return readIgnoredPathSnapshot(repositoryRoot).catch((error: unknown) => {
    if (fileErrorCode(error) === "ENOENT") return new Set<string>();
    throw error;
  });
}

async function readIgnoredPathsWithoutRepository(folder: string): Promise<Set<string>> {
  try {
    // `git init` sets this on macOS and Windows, where file names usually ignore case.
    const ignoreCase = process.platform === "darwin" || process.platform === "win32";
    return await withEmptyGitFolder((gitFolder) =>
      readIgnoredPathSnapshot(folder, [
        "-c",
        `core.ignoreCase=${ignoreCase}`,
        `--git-dir=${gitFolder}`,
        `--work-tree=${folder}`,
      ]),
    );
  } catch {
    return new Set();
  }
}

export const nodeGitRepositoryService: GitRepositoryService = {
  findRepositoryRoot: (path) => findGitRepositoryRoot(path),
  ignoredPathSnapshot: (repositoryRoot) => readIgnoredPathsInRepository(resolve(repositoryRoot)),
  ignoredPathsWithoutRepository: (folder) => readIgnoredPathsWithoutRepository(resolve(folder)),
  canonicalPath: canonicalGitPath,
};

export function gitRelativePath(repositoryRoot: string, absolutePath: string): string {
  return normalizeGitPath(relative(resolve(repositoryRoot), resolve(absolutePath)));
}

export function isGitIgnored(
  snapshot: ReadonlySet<string>,
  repositoryRelativePath: string,
): boolean {
  const path = normalizeGitPath(repositoryRelativePath);
  if (snapshot.has(path) || snapshot.has(`${path}/`)) return true;

  for (const ignored of snapshot) {
    if (ignored.endsWith("/") && path.startsWith(ignored)) return true;
  }
  return false;
}
