import type { PermissionAnswer } from "./driver";

// The permission requests a connection has open, so a cancel can withdraw them. Both drivers answer
// a request the same way in both versions.

/** Open permission requests, by session, so a cancel can withdraw them. */
export class OpenRequests {
  readonly #bySession = new Map<string, Set<AbortController>>();

  open(sessionId: string, agentSignal: AbortSignal): AbortController {
    const withdraw = new AbortController();
    if (agentSignal.aborted) withdraw.abort();
    else agentSignal.addEventListener("abort", () => withdraw.abort(), { once: true });
    const open = this.#bySession.get(sessionId) ?? new Set();
    open.add(withdraw);
    this.#bySession.set(sessionId, open);
    return withdraw;
  }

  close(sessionId: string, withdraw: AbortController) {
    this.#bySession.get(sessionId)?.delete(withdraw);
  }

  withdrawAll(sessionId: string) {
    for (const withdraw of this.#bySession.get(sessionId) ?? []) withdraw.abort();
  }
}

/** Settles with "cancelled" when `signal` aborts, else with what `answer` resolves to. */
export function unlessWithdrawn(
  answer: Promise<PermissionAnswer>,
  signal: AbortSignal,
): Promise<PermissionAnswer> {
  if (signal.aborted) return Promise.resolve("cancelled");
  return new Promise((resolve, reject) => {
    const withdrawn = () => resolve("cancelled");
    signal.addEventListener("abort", withdrawn, { once: true });
    answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", withdrawn));
  });
}

/** The answer to a permission request, in the shape both versions take. */
export function permissionOutcome(answer: PermissionAnswer) {
  return answer === "cancelled"
    ? { outcome: { outcome: "cancelled" as const } }
    : { outcome: { outcome: "selected" as const, optionId: answer.optionId } };
}

/** The prompts each session waits on, so closing the session can fail them. */
export class ClosingSessions {
  readonly #bySession = new Map<string, Set<(error: Error) => void>>();

  /** A promise that fails when the session closes. `stop` stops waiting. */
  wait(sessionId: string): { promise: Promise<never>; stop(): void } {
    const closed = Promise.withResolvers<never>();
    // A prompt that ended first never looks at it.
    closed.promise.catch(() => {});
    const waiting = this.#bySession.get(sessionId) ?? new Set();
    waiting.add(closed.reject);
    this.#bySession.set(sessionId, waiting);
    return { promise: closed.promise, stop: () => waiting.delete(closed.reject) };
  }

  /** Fails every prompt the session waits on. */
  close(sessionId: string) {
    const error = new Error("The session closed before the turn ended.");
    for (const reject of this.#bySession.get(sessionId) ?? []) reject(error);
    this.#bySession.delete(sessionId);
  }
}
