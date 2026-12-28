export type GitProgramErrorCode = "git-missing" | "git-too-old" | "git-placeholder";

/** No usable Git on this device. `message` is shown to users and says what to install. */
export class GitProgramError extends Error {
  constructor(
    readonly code: GitProgramErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "GitProgramError";
  }
}

/** A Git command that exited with a code the caller didn't allow, ran out of time, or didn't start. */
export class GitCommandError extends Error {
  constructor(
    readonly command: string,
    readonly exitCode: number | "timeout" | "spawn",
    /** Git's own text, for diagnostics. Never shown to users. */
    readonly stderr: string,
    /** The time limit the command had, in total or without output. */
    readonly timeoutMs: number,
  ) {
    super(`git ${command} failed (${exitCode})`);
    this.name = "GitCommandError";
  }
}
