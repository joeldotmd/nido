import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { ignoreFolderFlags, type ChangeWord } from "@nido/core";
import type { z } from "zod";
import {
  ChangeReportSchema,
  ChangeWorkSchema,
  type ChangeReport,
  type ChangeWork,
} from "./change-work.js";
import { timeLeft } from "./tools/tool.js";

const PROGRAM = join(import.meta.dir, "change-program.ts");

export type ChangeEnd<Answer> =
  | { kind: "answer"; answer: Answer }
  | { kind: "busy"; running: ChangeWord | null }
  | { kind: "failed"; message: string }
  /** The server received no usable result. The change may have taken effect. */
  | { kind: "lost" };

export type RunningChange<Answer> = {
  /** Set once the change has ended. */
  readonly end: ChangeEnd<Answer> | undefined;
  /** Waits until the change starts or ends, and returns whether it started. */
  hasStarted: () => Promise<boolean>;
  /** All callers stopped waiting before the child confirmed it had started. */
  readonly calledOff: boolean;
  /**
   * At the `performance.now()` deadline, return `running` if the change has started.
   * Otherwise, wait for the child process to confirm whether it started or gave up its turn.
   * Only the child knows which happened first.
   */
  wait: (options: {
    until?: number;
    signal?: AbortSignal;
  }) => Promise<ChangeEnd<Answer> | { kind: "running" }>;
};

/** Return null so the server can skip stray output and keep waiting for a report. */
function reportFrom(line: string): ChangeReport | null {
  try {
    return ChangeReportSchema.parse(JSON.parse(line));
  } catch {
    return null;
  }
}

/** The child can outlive the server. `onEnd` runs before callers receive the result. */
export function startChange<Output extends z.ZodType>(
  work: ChangeWork,
  output: Output,
  onEnd: () => Promise<void>,
): RunningChange<z.output<Output>> {
  type End = ChangeEnd<z.output<Output>>;
  const started = Promise.withResolvers<boolean>();
  const ended = Promise.withResolvers<End>();
  let hasStarted = false;
  let calledOff = false;
  let end: End | undefined;
  let waiting = 0;

  // Validate here so the server never reports that an invalid change may have taken effect.
  ChangeWorkSchema.parse(work);

  // Start in the server's folder and ignore local Bun settings. The app's folder may contain
  // a `bunfig.toml` that runs code.
  const child = spawn(process.execPath, [...ignoreFolderFlags(), PROGRAM], {
    cwd: import.meta.dir,
    detached: true,
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  // The server can exit while the change runs.
  child.unref();
  if ("unref" in child.stdout && typeof child.stdout.unref === "function") child.stdout.unref();

  let finishing = false;
  const finish = async (result: End) => {
    if (finishing) return;
    finishing = true;
    await onEnd().catch(() => undefined);
    end = result;
    started.resolve(hasStarted);
    ended.resolve(result);
  };
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    const sent = reportFrom(line);
    if (!sent) return;
    if (sent.kind === "started") {
      hasStarted = true;
      started.resolve(true);
    } else if (sent.kind === "answer") {
      const { success, data } = output.safeParse(sent.answer);
      void finish(success ? { kind: "answer", answer: data } : { kind: "lost" });
    } else void finish(sent);
  });
  lines.once("close", () => void finish({ kind: "lost" }));
  child.once("error", () => void finish({ kind: "lost" }));
  child.stdin.on("error", () => undefined);
  // Closing stdin cancels a change that's still waiting for its turn.
  child.stdin.write(`${JSON.stringify(work)}\n`);

  return {
    get end() {
      return end;
    },
    get calledOff() {
      return calledOff;
    },
    hasStarted: () => started.promise,
    async wait({ until, signal }) {
      signal?.throwIfAborted();
      const stopped = Promise.withResolvers<never>();
      const abort = () => stopped.reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      const limit = Promise.withResolvers<null>();
      const timer =
        until === undefined ? undefined : setTimeout(() => limit.resolve(null), timeLeft(until));
      waiting += 1;
      try {
        const first = await Promise.race([ended.promise, limit.promise, stopped.promise]);
        if (first) return first;
        if (await Promise.race([started.promise, stopped.promise])) return { kind: "running" };
        return await ended.promise;
      } finally {
        waiting -= 1;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        if (waiting === 0 && !hasStarted && end === undefined) {
          calledOff = true;
          child.stdin.end();
        }
      }
    },
  };
}
