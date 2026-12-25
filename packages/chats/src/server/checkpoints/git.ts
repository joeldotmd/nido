import { spawn } from "node:child_process";
import { isolatedGitCommand } from "@nido/core";

/** A Git process that exited with an error. `code` is Git's exit code. */
export class GitError extends Error {
  constructor(
    readonly args: readonly string[],
    readonly code: number | null,
    readonly stderr: string,
  ) {
    super(`Git ${args[0] ?? ""} failed (${code ?? "unknown"}): ${stderr.trim()}`);
    this.name = "GitError";
  }
}

export type GitRun = {
  /** Where Git runs, and the work tree for a checkpoint database. */
  directory: string;
  /** Git's variables, such as `GIT_DIR`, added after Core leaves Nido's own out. */
  env?: Readonly<Record<string, string>>;
  input?: string;
};

/**
 * Runs Git with a fixed argument list and no shell, as Core does (`isolatedGitCommand`): no hooks,
 * no fsmonitor program and no fetch. Returns its standard output. Throws `GitError` when Git exits
 * with an error.
 */
export function runGit(args: readonly string[], run: GitRun): Promise<Buffer> {
  const command = isolatedGitCommand(run.directory, args);
  return new Promise((resolve, reject) => {
    const child = spawn("git", command.args, {
      env: { ...command.env, ...run.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(stdout));
      else reject(new GitError(args, code, Buffer.concat(stderr).toString("utf8")));
    });
    // Git can exit before it reads its input; its exit code says why.
    child.stdin.on("error", () => undefined);
    child.stdin.end(run.input ?? "");
  });
}

/** The entries of Git's `-z` output. */
export function nulSeparated(output: Buffer): string[] {
  return output.toString("utf8").split("\0").filter(Boolean);
}
