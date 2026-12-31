import { join } from "node:path";
import { GitCommandError } from "../git/git-errors.js";
import type { GitRunner } from "../git/git-runner.js";

/** Returns paths matched by `.gitignore` files at or below `folder`. Paths are relative to `folder`. */
export type IgnoreCheck = (folder: string, paths: string[]) => Promise<Set<string>>;

/** Git looks for a `.gitignore` in every folder, which can be slow in a large Nest. */
const CHECK_TIMEOUT_MS = 10 * 60_000;

const splitNames = (output: Buffer) => output.toString("utf8").split("\0").filter(Boolean);

/**
 * Git can return a normal exit code after skipping an unreadable `.gitignore`. Check stderr
 * for missed rules. A symlink warning is harmless because Git never follows linked `.gitignore` files.
 */
function missedRules(stderr: string): boolean {
  return [...stderr.matchAll(/unable to access '.*': (.*)$/gmu)].some(
    ([, reason = ""]) => !/symbolic link/iu.test(reason),
  );
}

/**
 * Only `.gitignore` files count. Ignoring global rules keeps the result the same across accounts.
 * Git needs a repository, so pass any Nido history as `gitDir`. Never pass the user's repository
 * because Git would also apply its `info/exclude` rules.
 */
export function gitIgnoreCheck(git: GitRunner, gitDir: string): IgnoreCheck {
  return async (folder, paths) =>
    new Set((await checkIgnore(git, gitDir, folder, paths)).map(withoutPrefix));
}

/**
 * Finds the `.gitignore` that leaves out each path. All paths are relative to the Nest, and every
 * one must be ignored. `folder` is the repository whose rules count, or "" for the Nest.
 */
export function ignoreFileOf(git: GitRunner, gitDir: string) {
  return async (
    nestRoot: string,
    folder: string,
    paths: string[],
  ): Promise<Map<string, string>> => {
    const inside = folder === "" ? "" : `${folder}/`;
    const relative = paths.map((path) => path.slice(inside.length));
    const root = join(nestRoot, ...folder.split("/"));
    // For each path: the file, the line, the rule and the path.
    const fields = await checkIgnore(git, gitDir, root, relative, "--verbose");
    const files = new Map<string, string>();
    for (let index = 0; index + 3 < fields.length; index += 4) {
      const path = withoutPrefix(fields[index + 3] ?? "");
      files.set(inside + path, inside + withoutPrefix(fields[index] ?? ""));
    }
    return files;
  };
}

const withoutPrefix = (path: string) => path.replace(/^\.\//u, "");

async function checkIgnore(
  git: GitRunner,
  gitDir: string,
  folder: string,
  paths: string[],
  ...options: string[]
): Promise<string[]> {
  if (paths.length === 0) return [];
  const result = await git.run(["check-ignore", "--no-index", "-z", "--stdin", ...options], {
    gitDir,
    workTree: folder,
    // Prefix paths with "./" so Git treats a leading ":" literally. Git returns the prefix too.
    input: paths.map((path) => `./${path}\0`).join(""),
    timeoutMs: CHECK_TIMEOUT_MS,
    // 1 means that no path is listed.
    okExitCodes: [0, 1],
  });
  if (missedRules(result.stderr)) {
    throw new GitCommandError("check-ignore", result.exitCode, result.stderr, CHECK_TIMEOUT_MS);
  }
  return splitNames(result.stdout);
}

/**
 * Lists files that match a `.gitignore` rule but are tracked by the Nest's own repository.
 * `gitName` is the name of its `.git` entry.
 *
 * Another account may own the repository. Its `config` can tell Git to run programs when it
 * compares file contents. This command avoids those comparisons. Never add `--modified` or
 * another option that would trigger them.
 */
export async function trackedIgnoredFiles(
  git: GitRunner,
  nestRoot: string,
  gitName: string,
): Promise<Set<string>> {
  const result = await git.run(
    ["ls-files", "--cached", "--ignored", "--exclude-per-directory=.gitignore", "-z"],
    { gitDir: join(nestRoot, gitName), workTree: nestRoot, timeoutMs: CHECK_TIMEOUT_MS },
  );
  return new Set(splitNames(result.stdout));
}
