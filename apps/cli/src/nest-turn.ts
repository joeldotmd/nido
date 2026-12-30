import type { ActionTurn } from "@nido/core";

/** Commands take their turn here without waiting for other changes in the Nest. */
export function inTurn<Answer>(_turn: ActionTurn, task: () => Promise<Answer>): Promise<Answer> {
  return task();
}
