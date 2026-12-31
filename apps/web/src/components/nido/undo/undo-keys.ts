import type { QueryClient } from "@tanstack/react-query";
import { takesTyping } from "@nido/ui";
import { changesRunning, changesSettled, isChanging, newestUpload } from "../move/change-line";
import { followShownNest } from "./shown-nest";
import { changesRecorded, newestStep, newestStepUntil, nextMark } from "./undo-list";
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
 * Track the last shortcut waiting for an upload in each Nest separately so newer changes can still
 * be undone. Like `last`, `end` resolves to `false` if later shortcuts waiting on this one should
 * stop.
 */
type Waiting = { at: number; end: Promise<boolean> };
const waiting = new Map<string, Waiting>();

/**
 * Return `false` in text fields, editors, and menus, or when there’s no pending work or matching
 * history. Otherwise, process one press at a time and wait for running changes before choosing the
 * latest step. Undo waits for a pending replacement only if it started after the newest eligible
 * step or there’s no step yet. A failure or Nest switch discards the remaining presses.
 */
export function pressUndoKey(
  client: QueryClient,
  nestId: string,
  label: UndoLabel,
  target: EventTarget | null,
): boolean {
  if (isInText(target)) return false;
  const before = last.get(nestId);
  const isPending =
    before !== undefined ||
    waiting.has(nestId) ||
    isChanging(nestId) ||
    (label === "Undo" && newestUpload(nestId) !== undefined);
  if (!isPending && !newestStep(nestId, label)) return false;
  // Expect one new history entry for each pending change, excluding Undo and Redo.
  const expected = changesRecorded(nestId) + changesRunning(nestId);
  let left = false;
  const nest = followShownNest(() => (left = true));

  /**
   * Reverse the newest step at or before `at`. If an upload is next to undo, wait for it to add a
   * step. Stop if it doesn’t.
   */
  const takeNewest = async (at: number): Promise<boolean> => {
    if (left) return false;
    const step = newestStepUntil(nestId, label, at);
    const upload = label === "Undo" ? newestUpload(nestId, at) : undefined;
    if (!upload || (step && step.at > upload.at)) {
      return step ? undoChange(client, step.change, label, at) : true;
    }
    return (await upload.recorded) && takeNewest(at);
  };

  const run = async (goesOn: boolean) => {
    if (goesOn) await changesSettled(nestId);
    // A pending change didn’t add a history entry. Stop here so this keypress won’t undo an older
    // change.
    if (!goesOn || left || changesRecorded(nestId) < expected) {
      nest.stop();
      return false;
    }
    const at = nextMark();
    const step = newestStepUntil(nestId, label, at);
    const earlier = waiting.get(nestId);
    const upload = label === "Undo" ? newestUpload(nestId, at) : undefined;
    const waitsFor = Math.max(earlier?.at ?? 0, upload?.at ?? 0);
    const result = (
      earlier && !(step && step.at > earlier.at)
        ? earlier.end.then((ended) => ended && takeNewest(at))
        : takeNewest(at)
    ).finally(nest.stop);
    if (waitsFor === 0 || (step && step.at > waitsFor)) return result;
    // Let later shortcuts undo changes made while this one waits for the upload.
    const wait = { at, end: result };
    waiting.set(nestId, wait);
    void result.finally(() => {
      if (waiting.get(nestId) === wait) waiting.delete(nestId);
    });
    return true;
  };
  const press = (before ?? Promise.resolve(true)).then(run);
  last.set(nestId, press);
  void press.finally(() => {
    if (last.get(nestId) === press) last.delete(nestId);
  });
  return true;
}

/** Clear waiting presses between tests. */
export function forgetPresses(): void {
  last.clear();
  waiting.clear();
}
