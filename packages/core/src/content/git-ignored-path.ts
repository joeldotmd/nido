import { execFile } from "node:child_process";
import { missedRules } from "../git/missed-ignore-rules.js";
import { gitRelativePath, isolatedGitCommand } from "./git-repository.js";

const GIT_TIMEOUT_MS = 10_000;

export type GitIgnoredErrorCode =
  /** The path is untracked and matches a Git ignore rule. */
  | "ignored"
  /** Git is missing, failed, or couldn't read all its rules. */
  | "check-failed";

/** Nothing was changed. */
export class GitIgnoredError extends Error {
  constructor(
    readonly code: GitIgnoredErrorCode,
    path: string,
    cause?: unknown,
  ) {
    super(
      code === "ignored"
        ? `Unable to change \`${path}\`: Git ignores it`
        : `Unable to change \`${path}\`: Git couldn't check whether the path is ignored`,
      { cause },
    );
    this.name = "GitIgnoredError";
  }
}

function gitIgnores(repositoryRoot: string, path: string): Promise<boolean> {
  const { args, env } = isolatedGitCommand(repositoryRoot, ["check-ignore", "-q", "--", path]);
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      { env: { ...env, LC_ALL: "C" }, timeout: GIT_TIMEOUT_MS, windowsHide: true },
      (error, _stdout, stderr) => {
        // 1 means that Git doesn't ignore the path.
        if (error && error.code !== 1) return reject(error);
        if (missedRules(stderr)) return reject(new Error(stderr));
        resolve(error === null);
      },
    );
  });
}

/**
 * Throws if Git ignores `path` or can't check. The path doesn't have to exist. Files that Git
 * tracks count as not ignored. Every rule counts, including the user's own.
 */
export async function refuseGitIgnored(
  repositoryRoot: string,
  path: string,
  kind: "file" | "folder",
): Promise<void> {
  // "./" keeps Git from reading a leading ":" as an instruction. Rules such as `build/` match a
  // folder that doesn't exist yet only with the slash at the end.
  const inside = `./${gitRelativePath(repositoryRoot, path)}${kind === "folder" ? "/" : ""}`;
  const ignored = await gitIgnores(repositoryRoot, inside).catch((error: unknown) => {
    throw new GitIgnoredError("check-failed", path, error);
  });
  if (ignored) throw new GitIgnoredError("ignored", path);
}
