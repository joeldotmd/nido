import type { QueryClient } from "@tanstack/react-query";
import { takesTyping } from "@nido/ui";
import { changesSettled, isChanging } from "../move/change-line";
import { followShownNest } from "./shown-nest";
import { newestStep } from "./undo-list";
import type { UndoLabel } from "./undo-sentences";
import { undoChange } from "./undo-toast";

/**
 * Where Undo and Redo belong to the text: a page, including the controls inside it, and the Source
 * view. An open menu can belong to a page too.
 */
const TEXT = '[contenteditable]:not([contenteditable="false"]), .cm-editor, [role="menu"]';

const isInText = (target: EventTarget | null) =>
  target instanceof Element && (takesTyping(target) || target.closest(TEXT) !== null);

/** The last press in each Nest. It resolves to false if later presses shouldn't run. */
const last = new Map<string, Promise<boolean>>();

/**
 * Undo or redo the latest change in this Nest. Return false to leave the key to the browser while
 * the user is typing or when there's nothing to undo or redo.
 *
 * Presses run one at a time, after any change still running, so each finds the result of the one
 * before it. If one fails or the user leaves the Nest, the presses waiting behind it are dropped.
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
  let left = false;
  const nest = followShownNest(() => (left = true));
  const run = async (goesOn: boolean) => {
    if (goesOn) await changesSettled(nestId);
    nest.stop();
    if (!goesOn || left) return false;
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
