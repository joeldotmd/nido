import { NestTurnError, withNestTurn, type ActionTurn, type ChangeWord } from "@nido/core";

const MAX_WAIT_MS = 30_000;

/** The change never started because another change in the Nest kept running. */
export class NestBusyError extends Error {
  constructor(
    /** What ran when the wait began, if Core could tell. */
    readonly running: ChangeWord | null,
  ) {
    super("Another change is still running in this Nest");
    this.name = "NestBusyError";
  }
}

type TurnOptions = {
  /** Pass null for a repository outside every Nest; it needs no Nest turn. */
  nestRoot: string | null;
  /** Ends the wait. Once the change starts, nothing stops it. */
  signal?: AbortSignal;
  maxWaitMs?: number;
};

/**
 * Lets an action take its turn in the Nest. The action's context must start at the Nest's root
 * if its turn lists paths.
 */
export function turnsIn({ nestRoot, signal, maxWaitMs = MAX_WAIT_MS }: TurnOptions) {
  return async <Answer>(turn: ActionTurn, task: () => Promise<Answer>): Promise<Answer> => {
    signal?.throwIfAborted();
    if (nestRoot === null) return task();
    if (turn.kind === "receive") throw new Error("MCP has no uploads");
    const limit = AbortSignal.timeout(maxWaitMs);
    let running: ChangeWord | null = null;
    let started = false;
    try {
      return await withNestTurn(
        nestRoot,
        () => (turn.kind === "alone" ? { kind: "alone", paths: turn.paths() } : turn),
        {
          what: turn.kind === "alone" ? "change" : "save",
          signal: signal ? AbortSignal.any([signal, limit]) : limit,
          onWait: ({ what }) => (running = what),
        },
        () => {
          started = true;
          return task();
        },
      );
    } catch (error) {
      // The task can throw these errors too. Running it again could repeat a write.
      if (started) throw error;
      if (limit.aborted && error === limit.reason) throw new NestBusyError(running);
      if (!(error instanceof NestTurnError)) throw error;
      // Core can't write its tickets here, as on a full disk. The change doesn't depend on them.
      signal?.throwIfAborted();
      return task();
    }
  };
}
