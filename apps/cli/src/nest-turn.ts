import { relative, resolve, sep } from "node:path";
import {
  NestTurnError,
  withNestTurn,
  withNestTurns,
  type ActionTurn,
  type ChangeWord,
} from "@nido/core";
import { secondary } from "./ui/style.js";

const MAX_WAIT_MS = 30_000;
/** Most changes finish in under 1s. Keep short waits quiet. */
const QUIET_WAIT_MS = 1000;

/** Keep this in sync with the Web app's `WAITING_TOAST`. */
const WAITING_LINE = "Waiting for other changes to finish.";

/**
 * The wait expired before this change started. `trash empty` can reach this point after deleting
 * earlier items.
 */
export class NestBusyError extends Error {
  /** `trash empty` uses the reason on its own when it has a deletion count to report. */
  readonly reason: string;

  constructor(doing: string, running: ChangeWord | null, place: string) {
    const change = running === "upload" ? "an upload" : "another change";
    const reason = `${change} is still running in ${place}`;
    super(`Unable to ${doing}: ${reason}. Try again in a moment.`);
    this.name = "NestBusyError";
    this.reason = reason;
  }
}

type TurnOptions = {
  /** Pass `null` outside a Nest to run without a turn. */
  nestRoot: string | null;
  /**
   * Resolve the action's paths from this folder before making them relative to the Nest root.
   * Defaults to the Nest root.
   */
  folder?: string;
  /** The action and target after “Unable to”, as in “move `a.md`”. */
  doing: string;
  printError(line: string): void;
  maxWaitMs?: number;
  quietWaitMs?: number;
};

/** Wait for the action's turn in each Nest it needs. Report a long wait once on stderr. */
export function turnsIn({
  nestRoot,
  folder,
  doing,
  printError,
  maxWaitMs = MAX_WAIT_MS,
  quietWaitMs = QUIET_WAIT_MS,
}: TurnOptions) {
  return async <Answer>(turn: ActionTurn, task: () => Promise<Answer>): Promise<Answer> => {
    if (nestRoot === null) return task();
    if (turn.kind === "receive") throw new Error("The CLI can't receive uploads.");
    const limit = AbortSignal.timeout(maxWaitMs);
    let running: ChangeWord | null = null;
    let started = false;
    let waitingLine: ReturnType<typeof setTimeout> | undefined;
    const options = {
      what: turn.kind === "alone" ? ("change" as const) : ("save" as const),
      signal: limit,
      // Core can report a wait for each Nest. Schedule just one message for both.
      onWait: ({ what }: { what: ChangeWord | null }) => {
        running = what;
        waitingLine ??= setTimeout(() => printError(secondary(WAITING_LINE)), quietWaitMs);
      },
    };
    const start = () => {
      started = true;
      clearTimeout(waitingLine);
      return task();
    };
    const own = () =>
      turn.kind === "alone"
        ? { kind: turn.kind, paths: inNest(nestRoot, folder, turn.paths()) }
        : turn;
    const other = turn.kind === "alone" ? turn.other : undefined;
    try {
      if (!other) return await withNestTurn(nestRoot, own, options, start);
      const both = [
        { nestRoot, turn: own() },
        {
          nestRoot: other.nestRoot,
          turn: { kind: "alone" as const, paths: other.paths() },
        },
      ];
      return await withNestTurns(both, options, start);
    } catch (error) {
      // The task itself can throw the same errors. Retrying after it starts could repeat a write.
      if (started) throw error;
      if (limit.aborted && error === limit.reason) {
        throw new NestBusyError(doing, running, other ? "one of these Nests" : "this Nest");
      }
      if (!(error instanceof NestTurnError)) throw error;
      // If Core can't write a turn ticket, run the task without one. A full disk can prevent Core
      // from creating the ticket.
      return await task();
    } finally {
      clearTimeout(waitingLine);
    }
  };
}

function inNest(
  nestRoot: string,
  folder: string | undefined,
  paths: readonly string[] | undefined,
): readonly string[] | undefined {
  if (folder === undefined) return paths;
  return paths?.map(
    (path) => relative(nestRoot, resolve(folder, path)).split(sep).join("/") || ".",
  );
}
