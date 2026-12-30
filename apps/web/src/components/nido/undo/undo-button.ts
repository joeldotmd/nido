import type { MouseEvent } from "react";
import type { UndoLabel } from "./undo-sentences";

/** How long the message with Undo stays, in milliseconds; Nido's other messages keep theirs. */
export const UNDO_TOAST_MS = 10_000;

export type UndoButton = { label: UndoLabel; press(): void };

/**
 * Set both the timeout and the button, even when clearing them. Toast updates preserve omitted
 * fields. Handle each press once and ignore the second click of a double-click because it can land
 * on Redo.
 */
export function undoButtonOptions(button: UndoButton | undefined) {
  if (!button) return { timeout: undefined, actionProps: undefined };
  let pressed = false;
  return {
    timeout: UNDO_TOAST_MS,
    actionProps: {
      children: button.label,
      onClick: (event: MouseEvent) => {
        if (pressed || event.detail > 1) return;
        pressed = true;
        button.press();
      },
    },
  };
}
