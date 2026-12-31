import type { UndoLabel } from "./undo-sentences";
import type { UndoableChange } from "./undo-toast";

// Keep each Nest’s Undo and Redo history in this window, outside the view. Changes can finish after
// the user switches Nests.

/** Limit Undo and Redo separately in each Nest. */
export const UNDO_STEPS = 20;

/** `at` is the step’s place in the history, from `nextMark`. Lists run from newest to oldest. */
type Step = { change: UndoableChange; at: number };
type Steps = Record<UndoLabel, readonly Step[]>;

const NONE: Steps = { Undo: [], Redo: [] };
const lists = new Map<string, Steps>();
// Keep a running total for each Nest even when older changes drop out of the history.
const recorded = new Map<string, number>();
let marks = 0;

/** Return the next sequence number so we can order changes even when they finish out of order. */
export const nextMark = () => ++marks;

const stepsOf = (nestId: string) => lists.get(nestId) ?? NONE;

/**
 * Insert the change into the history for `label` and leave the other list alone. By default it goes
 * first. If you supply `at`, newer steps stay ahead of it.
 */
export function addStep(change: UndoableChange, label: UndoLabel, at = nextMark()): void {
  const steps = stepsOf(change.nestId);
  const newer = steps[label].filter((step) => step.at > at);
  const older = steps[label].filter((step) => step.at <= at);
  lists.set(change.nestId, {
    ...steps,
    [label]: [...newer, { change, at }, ...older].slice(0, UNDO_STEPS),
  });
}

/** Record a new change for Undo and clear Redo in this Nest, even if the change has no toast. */
export function recordChange(change: UndoableChange): void {
  lists.set(change.nestId, { ...stepsOf(change.nestId), Redo: [] });
  addStep(change, "Undo");
  recorded.set(change.nestId, changesRecorded(change.nestId) + 1);
}

/**
 * Place the upload in the undo history according to when it started. Keep later changes ahead of it
 * and preserve Redo only for steps undone since the upload began.
 */
export function recordUpload(change: UndoableChange, at: number): void {
  const steps = stepsOf(change.nestId);
  lists.set(change.nestId, { ...steps, Redo: steps.Redo.filter((step) => step.at > at) });
  addStep(change, "Undo", at);
}

/** The number of changes recorded in this Nest so far, not counting uploads, Undo, and Redo. */
export const changesRecorded = (nestId: string) => recorded.get(nestId) ?? 0;

/**
 * Remove the change by ID from both lists. A toast can undo an older change first. Return its
 * original position so any remaining steps stay below newer changes.
 */
export function removeStep({ nestId, changeId }: UndoableChange): number | undefined {
  const { Undo, Redo } = stepsOf(nestId);
  const removed = [...Undo, ...Redo].find((step) => step.change.changeId === changeId);
  const others = (steps: readonly Step[]) =>
    steps.filter((step) => step.change.changeId !== changeId);
  lists.set(nestId, { Undo: others(Undo), Redo: others(Redo) });
  return removed?.at;
}

/** Return the newest step at or before `until`, including its position in the history. */
export const newestStepUntil = (nestId: string, label: UndoLabel, until: number) =>
  stepsOf(nestId)[label].find((step) => step.at <= until);

export const newestStep = (nestId: string, label: UndoLabel): UndoableChange | undefined =>
  newestStepUntil(nestId, label, Infinity)?.change;

/** Clear all lists between tests. */
export function forgetSteps(): void {
  lists.clear();
  recorded.clear();
}
