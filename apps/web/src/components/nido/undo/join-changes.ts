import { severalTexts } from "../several/several-sentences";
import type { UndoLabel } from "./undo-sentences";
import type { UndoableChange } from "./undo-toast";

let nextId = 0;

/** A toast ID for one action on several items. */
export const severalToastId = () => `several-${nextId++}`;

/**
 * Group `parts` into one step in the order Undo or Redo will run them. A single change keeps its
 * own message.
 */
export function joinChanges(
  parts: readonly UndoableChange[],
  label: UndoLabel,
  toastId: string = severalToastId(),
): UndoableChange {
  const first = parts[0]!;
  if (parts.length === 1) return first;
  const { done, undone } = severalTexts(parts.map((part) => part.original));
  return {
    nestId: first.nestId,
    // Use the first change’s ID for `removeStep` because each change belongs to only one step.
    changeId: first.changeId,
    toastId,
    text: label === "Undo" ? done : undone,
    undoneText: label === "Undo" ? undone : done,
    original: first.original,
    parts,
  };
}
