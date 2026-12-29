import { Worker } from "node:worker_threads";
import { limiter } from "./catalog-parallel-read.js";
import type { MatchedText, MatchingLinesOptions } from "./matching-lines.js";

export type ExpressionWorkerInput = {
  source: string;
  caseSensitive: boolean;
  options: MatchingLinesOptions;
};

/**
 * A slow expression can keep a worker busy for minutes after `terminate()`. Count it
 * until it exits so slow searches can't use every CPU core. New searches wait when
 * both workers are busy.
 */
const MAX_WORKERS = 2;

const inWorkerPlace = limiter(MAX_WORKERS);

type Waiting = { resolve: (found: MatchedText) => void; reject: (error: unknown) => void };

/** Runs regular expressions in a worker so the calling thread stays responsive. */
export class ExpressionRunner {
  readonly #worker: Promise<Worker>;
  #started: Worker | undefined;
  readonly #waiting: Waiting[] = [];
  #failure: { error: unknown } | undefined;
  #ended = false;

  constructor(input: ExpressionWorkerInput) {
    this.#worker = new Promise((resolve, reject) => {
      inWorkerPlace(() => this.#run(input, resolve)).catch(reject);
    });
    // Let `match` report startup failures, even if the worker fails before the first call.
    this.#worker.catch(() => undefined);
  }

  /** Results arrive in call order. Pending calls may never settle after `end`. */
  async match(text: string): Promise<MatchedText> {
    const worker = await this.#worker;
    if (this.#failure) throw this.#failure.error;
    return new Promise((resolve, reject) => {
      this.#waiting.push({ resolve, reject });
      worker.postMessage(text);
    });
  }

  /** Returns immediately even if the worker is stuck. */
  end(): void {
    this.#ended = true;
    this.#started?.unref();
    void this.#started?.terminate();
  }

  /** Hold the worker's slot until it exits. */
  async #run(input: ExpressionWorkerInput, ready: (worker: Worker) => void): Promise<void> {
    if (this.#ended) return;
    const worker = new Worker(new URL("./expression-worker.ts", import.meta.url), {
      workerData: input,
    });
    this.#started = worker;
    worker.on("message", (found: MatchedText) => this.#waiting.shift()?.resolve(found));
    worker.on("error", (error) => this.#fail(error));
    ready(worker);
    await new Promise<void>((resolve) => worker.on("exit", () => resolve()));
    this.#fail(new Error("Unable to finish the search. The worker stopped."));
  }

  /** Save the first error for `match` in case the worker fails before it receives any text. */
  #fail(error: unknown): void {
    this.#failure ??= { error };
    for (const { reject } of this.#waiting.splice(0)) reject(this.#failure.error);
  }
}
