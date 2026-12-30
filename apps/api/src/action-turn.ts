import type { ActionTurn } from "@nido/core";
import type { NestQueue } from "./nest-queue.js";

/** Run an action's `task` in the Nest's queue. */
export function takeTurn<T>(
  queue: NestQueue,
  nestId: string,
  turn: ActionTurn,
  task: () => Promise<T>,
): Promise<T> {
  return turn.kind === "alone" ? queue.run(nestId, task, turn.paths) : queue.share(nestId, task);
}
