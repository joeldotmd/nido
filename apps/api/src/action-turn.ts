import type { ActionTurn } from "@nido/core";
import type { NestQueue } from "./nest-queue.js";

/** Run an action's `task` in the Nest's queue. */
export function takeTurn<T>(
  queue: NestQueue,
  nestId: string,
  turn: ActionTurn,
  task: () => Promise<T>,
): Promise<T> {
  switch (turn.kind) {
    case "alone":
      return queue.run(nestId, task, turn.paths);
    case "receive":
      return queue.stage(nestId, turn.folder, task);
    case "together":
      return queue.share(nestId, task);
  }
}
