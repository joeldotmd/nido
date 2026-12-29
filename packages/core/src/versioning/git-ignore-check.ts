import { join } from "node:path";
import type { GitRunner } from "../git/git-runner.js";

/** Which of `paths` the `.gitignore` files in `folder` list. Paths are relative to `folder`. */
export type IgnoreCheck = (folder: string, paths: string[]) => Promise<Set<string>>;

/** Git looks for a `.gitignore` in every folder, which can be slow in a large Nest. */
const CHECK_TIMEOUT_MS = 10 * 60_000;

const splitNames = (output: Buffer) => output.toString("utf8").split("\0").filter(Boolean);

/**
 * Only the `.gitignore` files count, not the user's global ignore file, so the answer is the same
 * whoever saves. Git needs a repository to run: `gitDir` is any history. Never give it a repository
 * of the user, because its `info/exclude` would count too.
 */
export function gitIgnoreCheck(git: GitRunner, gitDir: string): IgnoreCheck {
  return async (folder, paths) => {
    if (paths.length === 0) return new Set();
    const result = await git.run(["check-ignore", "--no-index", "-z", "--stdin"], {
      gitDir,
      workTree: folder,
      // Git takes a leading ":" as an instruction, so each path goes in, and comes back, with "./".
      input: paths.map((path) => `./${path}\0`).join(""),
      timeoutMs: CHECK_TIMEOUT_MS,
      // 1 means that no path is listed.
      okExitCodes: [0, 1],
    });
    return new Set(splitNames(result.stdout).map((path) => path.replace(/^\.\//u, "")));
  };
}

/**
 * The files that the Nest's own repository tracks although a `.gitignore` lists them. `gitName` is
 * the name of its `.git` entry.
 *
 * Another account may own that repository, and its `config` can name programs for Git to run. This
 * command compares no file contents, so it starts none. Don't add an option that does, such as
 * `--modified`.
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
