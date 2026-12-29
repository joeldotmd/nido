import { dirname, join, relative, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { devNull } from "node:os";
import { realpath } from "node:fs/promises";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";

export interface GitRepositoryService {
  findRepositoryRoot(path: string): Promise<string | null>;
  ignoredPathSnapshot(repositoryRoot: string): Promise<Set<string>>;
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
 * Every Git process Core starts uses this, and so do Chats' checkpoints, which add their own
 * `GIT_DIR`. Other accounts may be able to write the repository, and a planted `config` or `hooks/`
 * could run a program as whoever reads the Nest. So hooks, fsmonitor and every fetch are off, and
 * Git variables from Nido's own environment are left out. That makes it safer, not safe. Git's
 * ownership check stays on: a repository another account owns is refused unless the user trusts it.
 * No optional locks either, since Core only reads.
 */
export function isolatedGitCommand(
  directory: string,
  args: readonly string[],
): { args: string[]; env: NodeJS.ProcessEnv } {
  return {
    args: [
      "-c",
      `core.hooksPath=${devNull}`,
      "-c",
      "core.fsmonitor=false",
      "-C",
      directory,
      ...args,
    ],
    // No lazy fetch (newer Git), and no transport at all (every Git), so a fetch can't start.
    env: {
      ...withoutGitVariables(process.env),
      GIT_OPTIONAL_LOCKS: "0",
      GIT_NO_LAZY_FETCH: "1",
      GIT_ALLOW_PROTOCOL: "",
    },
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

export async function findGitRepositoryRoot(
  path: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<string | null> {
  let current = resolve(path);
  const target = await fs.stat(current);
  if (target && target.kind !== "directory") current = dirname(current);
  return resolveGitTopLevel(current);
}

async function readIgnoredPathSnapshot(repositoryRoot: string): Promise<Set<string>> {
  return new Promise((resolvePromise, reject) => {
    const command = isolatedGitCommand(repositoryRoot, [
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

export const nodeGitRepositoryService: GitRepositoryService = {
  findRepositoryRoot: (path) => findGitRepositoryRoot(path),
  ignoredPathSnapshot: (repositoryRoot) => readIgnoredPathSnapshot(resolve(repositoryRoot)),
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
