import { severalTexts } from "../several/several-sentences";
import type { UndoLabel } from "./undo-sentences";
import type { UndoableChange } from "./undo-toast";

let nextId = 0;

/** A toast ID for one action on several items. */
export const severalToastId = () => `several-${nextId++}`;

/**
 * Make one step of `parts`, listed in the order the next press of `label` reverses them. A single
 * change stays as it is, with its own message.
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
    // `removeStep` finds the step by this ID. No other step has a change of this group.
    changeId: first.changeId,
    toastId,
    text: label === "Undo" ? done : undone,
    undoneText: label === "Undo" ? undone : done,
    original: first.original,
    parts,
  };
}
