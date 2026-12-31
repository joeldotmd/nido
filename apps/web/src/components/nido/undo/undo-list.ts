import type { UndoLabel } from "./undo-sentences";
import type { UndoableChange } from "./undo-toast";

// What this window can undo and redo with the keyboard, one list per Nest. Keep the lists outside
// the Nest view because a change can finish after the user switches Nests.

/** Keep only the latest changes in each direction. */
export const UNDO_STEPS = 20;

type Steps = Record<UndoLabel, readonly UndoableChange[]>;

const NONE: Steps = { Undo: [], Redo: [] };
const lists = new Map<string, Steps>();
const stepsOf = (nestId: string) => lists.get(nestId) ?? NONE;

/** Add a change that `label` can reverse next, keeping the other direction as it is. */
export function addStep(change: UndoableChange, label: UndoLabel): void {
  const steps = stepsOf(change.nestId);
  lists.set(change.nestId, {
    ...steps,
    [label]: [change, ...steps[label]].slice(0, UNDO_STEPS),
  });
}

/**
 * Record a change the user just made, whether or not it shows a toast. Nothing can be redone after
 * a new change. Every kind of change that can be undone comes through here.
 */
export function recordChange(change: UndoableChange): void {
  lists.set(change.nestId, { ...stepsOf(change.nestId), Redo: [] });
  addStep(change, "Undo");
}

/** Remove a change wherever it is, since a toast can undo one that isn't the latest. */
export function removeStep({ nestId, changeId }: UndoableChange): void {
  const { Undo, Redo } = stepsOf(nestId);
  const others = (steps: readonly UndoableChange[]) =>
    steps.filter((step) => step.changeId !== changeId);
  lists.set(nestId, { Undo: others(Undo), Redo: others(Redo) });
}

export const newestStep = (nestId: string, label: UndoLabel): UndoableChange | undefined =>
  stepsOf(nestId)[label][0];

/** Clear all lists between tests. */
export const forgetSteps = () => lists.clear();
