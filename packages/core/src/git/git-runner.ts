import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { isolatedGitConfigArgs, isolatedGitEnv, type GitProtocol } from "./git-environment.js";
import type { GitProgram } from "./git-program.js";
import { GitCommandError } from "./git-errors.js";

export type GitRunOptions = {
  /** The history. Passed as `--git-dir`, so Git never searches for a repository. */
  gitDir?: string;
  /** The folder whose files a command reads. Passed as `--work-tree`. */
  workTree?: string;
  indexFile?: string;
  /** Written to the command's standard input. Paths go here, separated by NUL. */
  input?: string | Uint8Array;
  env?: Record<string, string>;
  /** How long the whole command may take. `DEFAULT_GIT_TIMEOUT_MS` when left out. */
  timeoutMs?: number;
  /**
   * For long commands, used instead of `timeoutMs`: how long Git may go without printing anything.
   * Many commands print only when asked, with `--progress` for example.
   */
  silenceTimeoutMs?: number;
  /** Cancels the command. The call rejects with the signal's reason once Git has ended. */
  signal?: AbortSignal;
  /** Lets Git copy from another folder on this device. Every protocol is off when left out. */
  allowProtocol?: GitProtocol;
  /** Other repositories the command reads, for Git's ownership check. */
  alsoTrust?: string[];
  /** Exit codes that aren't a failure. Only 0 by default. */
  okExitCodes?: number[];
};

export type GitRunResult = { exitCode: number; stdout: Buffer; stderr: string };

export type GitRunner = {
  program: GitProgram;
  run(args: string[], options?: GitRunOptions): Promise<GitRunResult>;
};

/** The part of a child process the runner uses, so a test can stand in for one. */
export type GitChild = {
  /** Set when the process started. On Linux and macOS it's also the ID of its process group. */
  pid?: number | undefined;
  stdout: { on(event: "data", listener: (chunk: Buffer) => void): unknown; destroy?(): unknown };
  stderr: { on(event: "data", listener: (chunk: Buffer) => void): unknown; destroy?(): unknown };
  stdin: {
    on(event: "error", listener: (error: Error) => void): unknown;
    end(input: string | Uint8Array): unknown;
    destroy?(): unknown;
  };
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "close", listener: (code: number | null) => void): unknown;
  kill(signal: "SIGTERM" | "SIGKILL"): unknown;
};

export type SpawnGit = (
  file: string,
  args: string[],
  options: { cwd: string; env: Record<string, string> },
) => GitChild;

// On Linux and macOS, Git leads its own process group, so a stop signal also reaches the helpers
// it starts (`pack-objects`, `index-pack`), which share its output pipes.
const spawnGit: SpawnGit = (file, args, options) =>
  spawn(file, args, {
    ...options,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    detached: process.platform !== "win32",
  });

export const DEFAULT_GIT_TIMEOUT_MS = 2 * 60_000;
const STDERR_LIMIT = 64 * 1024;
const KILL_GRACE_MS = 2_000;

/** Signals Git's whole process group where there is one, otherwise Git alone. */
function stop(child: GitChild, signal: "SIGTERM" | "SIGKILL", platform: NodeJS.Platform): void {
  if (platform !== "win32" && child.pid !== undefined) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // The group has already ended; signal the process itself as well, which is harmless.
    }
  }
  child.kill(signal);
}

/**
 * Runs Git for version history, isolated from the user's Git setup: no user, global or system
 * config, no hooks, no signing, no line-ending changes, and none of the `GIT_*` variables Nido's
 * own process carries. Every history command goes through here.
 */
export function createGitRunner(options: {
  program: GitProgram;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  spawn?: SpawnGit;
  /** How long a stopped command gets to end before it's killed. Tests shorten it. */
  killGraceMs?: number;
}): GitRunner {
  const platform = options.platform ?? process.platform;
  const killGraceMs = options.killGraceMs ?? KILL_GRACE_MS;
  const baseEnv = options.env ?? process.env;
  const start = options.spawn ?? spawnGit;
  return {
    program: options.program,
    run(args, run = {}) {
      const trusted = [run.gitDir, ...(run.alsoTrust ?? [])].filter(
        (path): path is string => path !== undefined,
      );
      const argv = [
        ...isolatedGitConfigArgs(trusted),
        ...(run.gitDir ? [`--git-dir=${run.gitDir}`] : []),
        ...(run.workTree ? [`--work-tree=${run.workTree}`] : []),
        ...args,
      ];
      const variables = { ...run.env };
      if (run.indexFile) variables.GIT_INDEX_FILE = run.indexFile;
      const env = isolatedGitEnv(baseEnv, platform, variables, run.allowProtocol);
      const command = args.find((arg) => !arg.startsWith("-") && !arg.includes("=")) ?? "git";
      const ok = run.okExitCodes ?? [0];
      const limitMs = run.silenceTimeoutMs ?? run.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;
      const { signal } = run;

      return new Promise<GitRunResult>((resolve, reject) => {
        signal?.throwIfAborted();
        // Git reads the paths it's given relative to the folder it runs in when that folder is
        // inside the working folder, so a command with a working folder runs at its top. The
        // history is always named, so Git never searches that folder for a repository. Without
        // one, it runs next to the history (which may not exist yet, for `init`).
        const cwd = run.workTree ?? (run.gitDir ? dirname(run.gitDir) : tmpdir());
        const child = start(options.program.path, argv, { cwd, env });
        const out: Buffer[] = [];
        let stderr = "";
        /** Why the runner stopped Git, once it has. */
        let stopReason: (() => unknown) | undefined;
        let settled = false;
        let limitTimer: ReturnType<typeof setTimeout> | undefined;
        let killTimer: ReturnType<typeof setTimeout> | undefined;

        const settle = (finish: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(limitTimer);
          clearTimeout(killTimer);
          signal?.removeEventListener("abort", cancel);
          finish();
        };
        const stopFor = (reason: () => unknown) => {
          if (settled || stopReason) return;
          stopReason = reason;
          clearTimeout(limitTimer);
          killTimer = setTimeout(() => {
            stop(child, "SIGKILL", platform);
            // "close" waits for every process holding Git's output pipes. A helper that outlives
            // the kill (on a stuck drive, say) would hold the save's lock forever, so the call
            // returns now and lets go of the pipes.
            settle(() => reject(reason()));
            child.stdin.destroy?.();
            child.stdout.destroy?.();
            child.stderr.destroy?.();
          }, killGraceMs);
          // SIGTERM first, so Git can remove its own lock files.
          stop(child, "SIGTERM", platform);
        };
        const cancel = () => stopFor(() => signal?.reason);
        const startLimit = () => {
          clearTimeout(limitTimer);
          limitTimer = setTimeout(
            () => stopFor(() => new GitCommandError(command, "timeout", stderr, limitMs)),
            limitMs,
          );
        };
        const heard = () => {
          if (run.silenceTimeoutMs !== undefined && !settled && !stopReason) startLimit();
        };

        startLimit();
        signal?.addEventListener("abort", cancel, { once: true });
        child.stdout.on("data", (chunk) => {
          out.push(chunk);
          heard();
        });
        child.stderr.on("data", (chunk) => {
          if (stderr.length < STDERR_LIMIT) stderr += chunk.toString("utf8");
          heard();
        });
        // Git may exit before it has read all its input; the exit code says what happened.
        child.stdin.on("error", () => undefined);
        child.on("error", (error) => {
          settle(() => reject(new GitCommandError(command, "spawn", String(error), limitMs)));
        });
        child.on("close", (code) => {
          settle(() => {
            if (stopReason) return reject(stopReason());
            const exitCode = code ?? -1;
            if (!ok.includes(exitCode)) {
              return reject(new GitCommandError(command, exitCode, stderr, limitMs));
            }
            resolve({ exitCode, stdout: Buffer.concat(out), stderr });
          });
        });
        child.stdin.end(run.input ?? "");
      });
    },
  };
}
