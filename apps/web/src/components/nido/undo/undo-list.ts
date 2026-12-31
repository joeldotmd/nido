import type { UndoLabel } from "./undo-sentences";
import type { UndoableChange } from "./undo-toast";

// Keep each Nest’s Undo and Redo history in this window, outside the view. Changes can finish after
// the user switches Nests.

/** Limit Undo and Redo separately in each Nest. */
export const UNDO_STEPS = 20;

type Steps = Record<UndoLabel, readonly UndoableChange[]>;

const NONE: Steps = { Undo: [], Redo: [] };
const lists = new Map<string, Steps>();
// How many changes each Nest has recorded, including those that have left its history.
const recorded = new Map<string, number>();
const stepsOf = (nestId: string) => lists.get(nestId) ?? NONE;

/** Put this change first in the history for `label` without changing the opposite history. */
export function addStep(change: UndoableChange, label: UndoLabel): void {
  const steps = stepsOf(change.nestId);
  lists.set(change.nestId, {
    ...steps,
    [label]: [change, ...steps[label]].slice(0, UNDO_STEPS),
  });
}

/** Record a new change for Undo and clear Redo in this Nest, even if the change has no toast. */
export function recordChange(change: UndoableChange): void {
  lists.set(change.nestId, { ...stepsOf(change.nestId), Redo: [] });
  addStep(change, "Undo");
  recorded.set(change.nestId, changesRecorded(change.nestId) + 1);
}

/** The number of changes recorded in this Nest so far, not counting Undo and Redo. */
export const changesRecorded = (nestId: string) => recorded.get(nestId) ?? 0;

/** Remove the change by ID from both lists. A toast can undo an older change first. */
export function removeStep({ nestId, changeId }: UndoableChange): void {
  const { Undo, Redo } = stepsOf(nestId);
  const others = (steps: readonly UndoableChange[]) =>
    steps.filter((step) => step.changeId !== changeId);
  lists.set(nestId, { Undo: others(Undo), Redo: others(Redo) });
}

export const newestStep = (nestId: string, label: UndoLabel): UndoableChange | undefined =>
  stepsOf(nestId)[label][0];

/** Clear all lists between tests. */
export function forgetSteps(): void {
  lists.clear();
  recorded.clear();
}
