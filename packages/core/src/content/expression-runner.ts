import { spawn, type ChildProcess } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { limiter } from "./catalog-parallel-read.js";
import type { MatchedText, MatchingLinesOptions } from "./matching-lines.js";

export type ExpressionInput = {
  source: string;
  caseSensitive: boolean;
  options: MatchingLinesOptions;
};

/** The first message sets the expression and options. The rest each contain one file's text. */
export type ExpressionMessage = ExpressionInput | string;

const PROCESS_FILE = fileURLToPath(new URL("./expression-process.ts", import.meta.url));

/** Each slow match can occupy a CPU core, so additional searches wait for a free slot. */
const MAX_PROCESSES = 2;

const inProcessPlace = limiter(MAX_PROCESSES);

/** The child process failed to start or exited before it finished matching. */
export class ExpressionProcessError extends Error {
  constructor(cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Unable to run the regular expression. ${reason}`, { cause });
    this.name = "ExpressionProcessError";
  }
}

/**
 * Runs Nido's script directly with Bun, without a shell. Bun can load code from a config file
 * in its working directory, so start it in the script's directory, never in the user's folder.
 */
export function startExpressionProcess(bunPath = process.execPath): ChildProcess {
  const { SystemRoot } = process.env;
  return spawn(bunPath, ["--no-env-file", PROCESS_FILE], {
    cwd: dirname(PROCESS_FILE),
    // Windows needs `SystemRoot` to start the process.
    env: process.platform === "win32" ? { SystemRoot } : {},
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
    windowsHide: true,
  });
}

type Waiting = { resolve: (found: MatchedText) => void; reject: (error: unknown) => void };

/**
 * Some regular expressions never finish on certain lines. `terminate()` can't stop a worker
 * thread during such a match, but we can kill the child process that runs it.
 */
export class ExpressionRunner {
  readonly #child: Promise<ChildProcess>;
  #started: ChildProcess | undefined;
  /** The child replies in order, so each reply belongs to the oldest pending call. */
  readonly #waiting: Waiting[] = [];
  #failure: ExpressionProcessError | undefined;
  #ended = false;

  constructor(input: ExpressionInput, bunPath?: string) {
    this.#child = new Promise((resolve, reject) => {
      inProcessPlace(() => this.#run(input, bunPath, resolve)).catch((error: unknown) =>
        reject(new ExpressionProcessError(error)),
      );
    });
    // `match` reports startup errors to the caller.
    this.#child.catch(() => undefined);
  }

  /** Resolves calls in order. Pending calls may never settle after `end()`. */
  async match(text: string): Promise<MatchedText> {
    const child = await this.#child;
    if (this.#failure) throw this.#failure;
    return new Promise((resolve, reject) => {
      this.#waiting.push({ resolve, reject });
      this.#send(child, text);
    });
  }

  /** Stops the child even if it's still matching a line. */
  end(): void {
    this.#ended = true;
    this.#started?.kill("SIGKILL");
  }

  /** Keeps the slot until the child exits. */
  async #run(
    input: ExpressionInput,
    bunPath: string | undefined,
    ready: (child: ChildProcess) => void,
  ): Promise<void> {
    if (this.#ended) return;
    const child = startExpressionProcess(bunPath);
    this.#started = child;
    await new Promise<void>((resolve) => {
      child.on("exit", () => resolve());
      child.on("error", (error) => {
        this.#fail(error);
        // A failed start won't emit an `exit` event.
        if (child.pid === undefined) resolve();
        else child.kill("SIGKILL");
      });
      child.on("message", (found: MatchedText) => this.#waiting.shift()?.resolve(found));
      this.#send(child, input);
      ready(child);
    });
    this.#fail(new Error("The child process exited before matching finished."));
  }

  #send(child: ChildProcess, message: ExpressionMessage): void {
    try {
      child.send(message, (error) => {
        if (error) this.#fail(error);
      });
    } catch (error) {
      this.#fail(error);
    }
  }

  /** Save the first error for `match` even if no file has been sent yet. */
  #fail(cause: unknown): void {
    this.#failure ??= new ExpressionProcessError(cause);
    for (const { reject } of this.#waiting.splice(0)) reject(this.#failure);
  }
}
