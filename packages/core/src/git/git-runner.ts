import { spawn } from "node:child_process";
import { constants, setPriority, tmpdir } from "node:os";
import { dirname } from "node:path";
import { endWindowsProcessTree } from "../filesystem/windows-process-tree.js";
import {
  isolatedGitConfigArgs,
  isolatedGitEnv,
  syncedGitConfigArgs,
  type GitProtocol,
} from "./git-environment.js";
import type { GitProgram } from "./git-program.js";
import { GitCommandError } from "./git-errors.js";

export type GitRunOptions = {
  /** Pass the history path as `--git-dir` so Git skips repository discovery. */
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
   * For long commands, this replaces `timeoutMs` and resets on output to stdout or stderr.
   * A command can time out while it's still working. Many need `--progress` to print anything.
   */
  silenceTimeoutMs?: number;
  /** Cancels the command. The call rejects with the signal's reason once Git has ended. */
  signal?: AbortSignal;
  /** Lets Git copy from another folder on this device. Every protocol is off when left out. */
  allowProtocol?: GitProtocol;
  /** Ask Git to sync new objects and, on Git 2.36 or later, branch updates to disk. */
  syncWrites?: boolean;
  /** Lets other programs go first. The helpers that Git starts get the same priority. */
  lowPriority?: boolean;
  /** Exit codes that aren't a failure. Only 0 by default. */
  okExitCodes?: number[];
};

export type GitRunResult = { exitCode: number; stdout: Buffer; stderr: string };

export type GitRunner = {
  program: GitProgram;
  run(args: string[], options?: GitRunOptions): Promise<GitRunResult>;
};

/** The same runner, with every command cancelled by `signal`. */
export function withSignal(git: GitRunner, signal: AbortSignal | undefined): GitRunner {
  if (!signal) return git;
  return {
    program: git.program,
    run: (args, options) => git.run(args, { ...options, signal }),
  };
}

/** Tests can simulate a Git process by implementing just these members. */
export type GitChild = {
  /** Set when the process started. On Linux and macOS it's also the ID of its process group. */
  pid?: number | undefined;
  /** Null while the process runs. */
  exitCode?: number | null;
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

/**
 * Signals Git's process group on Linux and macOS. On Windows this reaches only the
 * process we started, so we use it as a fallback after `taskkill`.
 */
function stop(child: GitChild, signal: "SIGTERM" | "SIGKILL", platform: NodeJS.Platform): void {
  if (platform !== "win32" && child.pid !== undefined) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // The group may have exited. It's harmless to try signaling Git directly.
    }
  }
  child.kill(signal);
}

function lowerPriority(pid: number): void {
  try {
    setPriority(pid, constants.priority.PRIORITY_LOW);
  } catch {
    // It has ended already, or the system doesn't allow it.
  }
}

/**
 * Run all version history commands here to isolate them from the user's Git setup.
 * The runner ignores user, global and system config and inherited `GIT_*` variables.
 * It disables hooks, fsmonitor, signing, and `core.autocrlf`. Rules in the work tree's
 * `.gitattributes` can still convert line endings.
 *
 * The caller must make sure no other account can write the history. Git skips its ownership
 * check for the history and can still run programs specified in the history's own `config`.
 */
export function createGitRunner(options: {
  program: GitProgram;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  spawn?: SpawnGit;
  endWindowsTree?: (pid: number) => Promise<void>;
  /** How long a stopped command gets to end before it's killed. Tests shorten it. */
  killGraceMs?: number;
}): GitRunner {
  const platform = options.platform ?? process.platform;
  const killGraceMs = options.killGraceMs ?? KILL_GRACE_MS;
  const baseEnv = options.env ?? process.env;
  const start = options.spawn ?? spawnGit;
  const endWindowsTree = options.endWindowsTree ?? endWindowsProcessTree;
  return {
    program: options.program,
    run(args, run = {}) {
      const argv = [
        ...isolatedGitConfigArgs(run.gitDir),
        ...(run.syncWrites ? syncedGitConfigArgs(options.program.version) : []),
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
        // Inside a work tree, Git resolves paths relative to the current directory. Run at the
        // root so paths match, and name the history with `--git-dir` so Git won't search there.
        // Without a work tree, use the history's parent. `init` may still need to create the
        // history directory.
        const cwd = run.workTree ?? (run.gitDir ? dirname(run.gitDir) : tmpdir());
        const child = start(options.program.path, argv, { cwd, env });
        if (run.lowPriority && child.pid !== undefined) lowerPriority(child.pid);
        const out: Buffer[] = [];
        let stderr = "";
        /** The first cancellation or timeout determines why the call rejects. */
        let stopReason: (() => unknown) | undefined;
        /** On Windows, wait for `taskkill` to finish even if the launcher closes its pipes first. */
        let treeEnded: Promise<void> | undefined;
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
          if (platform === "win32") {
            // The `git.exe` on `PATH` usually launches Git as a child. Killing just the launcher
            // can leave Git writing to the history. Stop the tree while the launcher still runs.
            const { pid, exitCode = null } = child;
            treeEnded =
              pid !== undefined && exitCode === null ? endWindowsTree(pid) : Promise.resolve();
            void treeEnded.then(killAfterGrace);
            return;
          }
          killAfterGrace();
          // SIGTERM first, so Git can remove its own lock files.
          stop(child, "SIGTERM", platform);
        };
        const killAfterGrace = () => {
          if (settled) return;
          killTimer = setTimeout(() => {
            stop(child, "SIGKILL", platform);
            // Git's "close" event waits for all helpers to close their pipes. A helper stuck on
            // a drive can outlive SIGKILL and hold the save lock indefinitely. Reject now and
            // release the pipes so the caller can release the lock.
            settle(() => reject(stopReason?.()));
            child.stdin.destroy?.();
            child.stdout.destroy?.();
            child.stderr.destroy?.();
          }, killGraceMs);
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
        // Git may exit before reading all its input. Use its exit code to determine the result.
        child.stdin.on("error", () => undefined);
        child.on("error", (error) => {
          settle(() => reject(new GitCommandError(command, "spawn", String(error), limitMs)));
        });
        child.on("close", async (code) => {
          if (treeEnded) await treeEnded;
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
