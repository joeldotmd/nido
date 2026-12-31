import type { QueryClient } from "@tanstack/react-query";
import { takesTyping } from "@nido/ui";
import { changesRunning, changesSettled, isChanging } from "../move/change-line";
import { followShownNest } from "./shown-nest";
import { changesRecorded, newestStep } from "./undo-list";
import type { UndoLabel } from "./undo-sentences";
import { undoChange } from "./undo-toast";

/**
 * Leave Undo and Redo to the editor in page content, embedded controls, and Source view. Skip open
 * menus and property fields too. Property edits don’t enter the file history, so Undo there could
 * reverse an unrelated change.
 */
const TEXT =
  '[contenteditable]:not([contenteditable="false"]), .cm-editor, [role="menu"], [data-property-area]';

const isInText = (target: EventTarget | null) =>
  target instanceof Element && (takesTyping(target) || target.closest(TEXT) !== null);

/**
 * The most recent shortcut in each Nest resolves to `false` if the remaining presses should be
 * discarded.
 */
const last = new Map<string, Promise<boolean>>();

/**
 * Return `false` in text fields, editors, and menus, or when there’s no pending work or matching
 * history. Otherwise, process one press at a time and wait for running changes before choosing the
 * latest step. A failure or Nest switch discards the remaining presses.
 */
export function pressUndoKey(
  client: QueryClient,
  nestId: string,
  label: UndoLabel,
  target: EventTarget | null,
): boolean {
  if (isInText(target)) return false;
  const before = last.get(nestId);
  if (!before && !isChanging(nestId) && !newestStep(nestId, label)) return false;
  // Expect one new history entry for each pending change, excluding Undo and Redo.
  const expected = changesRecorded(nestId) + changesRunning(nestId);
  let left = false;
  const nest = followShownNest(() => (left = true));
  const run = async (goesOn: boolean) => {
    if (goesOn) await changesSettled(nestId);
    nest.stop();
    if (!goesOn || left) return false;
    // A pending change didn’t add a history entry. Stop here so this keypress won’t undo an older
    // change.
    if (changesRecorded(nestId) < expected) return false;
    const step = newestStep(nestId, label);
    return step ? undoChange(client, step, label) : true;
  };
  const press = (before ?? Promise.resolve(true)).then(run);
  last.set(nestId, press);
  void press.finally(() => {
    if (last.get(nestId) === press) last.delete(nestId);
  });
  return true;
}

/** Clear waiting presses between tests. */
export const forgetPresses = () => last.clear();
