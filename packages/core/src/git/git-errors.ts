export type GitProgramErrorCode = "git-missing" | "git-too-old" | "git-placeholder";

/** No usable Git was found. Show users `message` so they know what to install. */
export class GitProgramError extends Error {
  constructor(
    readonly code: GitProgramErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "GitProgramError";
  }
}

/**
 * Git couldn't start, timed out, returned an unexpected exit code, or warned that its result
 * was incomplete. For example, `check-ignore` can succeed even when it skips a `.gitignore` file.
 */
export class GitCommandError extends Error {
  constructor(
    readonly command: string,
    readonly exitCode: number | "timeout" | "spawn",
    /** Git's own text, for diagnostics. Never shown to users. */
    readonly stderr: string,
    /** The limit on total runtime or time without output. */
    readonly timeoutMs: number,
  ) {
    super(`git ${command} failed (${exitCode})`);
    this.name = "GitCommandError";
  }
}
