import { undoChange } from "@/api/undos";
import type { Editor } from "@tiptap/react";
import { showFailed, showNotMoved } from "./move-block-messages";
import { notUndone, staysInBoth } from "./move-block-sentences";
import { FROM_CORE } from "./page-typing";
import { pageSaveQueues, type PageSaving } from "./use-page-saving";
import { isMacPlatform } from "../use-show-hidden";

/**
 * Wait for the current save, undo the move, and reload the source page. Report any copy left at the
 * destination.
 */
export async function undoBlockMove(
  { target, readAgain }: PageSaving,
  changeId: string,
  place: string,
): Promise<void> {
  const undo = () => undoChange(target.nestId, changeId);
  try {
    const queue = pageSaveQueues.get(target);
    const answer = await (queue ? queue.between(undo) : undo());
    if (answer.state === "failed") showNotMoved(notUndone(answer.error));
    else if (answer.steps.some((step) => step.action === "move-blocks" && step.kept.length > 0)) {
      showNotMoved(staysInBoth(place));
    }
    readAgain();
  } catch (error) {
    showFailed(error);
    // Reload the page. Core may have undone the move even if the response never arrived.
    readAgain();
  }
}

/** Read the letter typed. For letters outside ASCII, such as Cyrillic, use the physical key. */
const isZ = ({ key, code }: KeyboardEvent) =>
  key.toLowerCase() === "z" || (code === "KeyZ" && key.length === 1 && key.charCodeAt(0) > 127);

/** ⌘Z on a Mac and Ctrl+Z elsewhere, like the editor's own undo. */
const isUndoKey = (event: KeyboardEvent) =>
  (isMacPlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
  !event.shiftKey &&
  !event.altKey &&
  isZ(event);

type MoveKeys = { add(undo: () => void): void; drop(undo: () => void): void };

/** Use one listener per editor so the newest move gets the undo shortcut first. */
const keysOf = new WeakMap<Editor, MoveKeys>();

/**
 * The editor can only undo changes on the current page. Handle moves separately, newest first. A
 * local edit clears the list of moves. The returned function removes only this move. If the page closed
 * during the move, there's no editor to listen to.
 */
export function undoWithKeys(editor: Editor, undo: () => void): () => void {
  if (editor.isDestroyed) return () => {};
  const keys = keysOf.get(editor) ?? listen(editor);
  keys.add(undo);
  return () => keys.drop(undo);
}

function listen(editor: Editor): MoveKeys {
  const { dom } = editor.view;
  let undos: (() => void)[] = [];
  const keep = (left: (() => void)[]) => {
    undos = left;
    if (undos.length > 0) return;
    dom.removeEventListener("keydown", pressed, true);
    editor.off("transaction", changed);
    // After a local edit, Undo in an older notification can still run. Don't remove the listener
    // for newer moves.
    if (keysOf.get(editor) === keys) keysOf.delete(editor);
  };
  const pressed = (event: KeyboardEvent) => {
    const newest = undos.at(-1);
    if (newest === undefined || !isUndoKey(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    keep(undos.slice(0, -1));
    newest();
  };
  const changed = ({ transaction }: { transaction: Editor["state"]["tr"] }) => {
    if (transaction.docChanged && transaction.getMeta(FROM_CORE) !== true) keep([]);
  };
  dom.addEventListener("keydown", pressed, true);
  editor.on("transaction", changed);
  const keys: MoveKeys = {
    add: (undo) => keep([...undos, undo]),
    drop: (undo) => keep(undos.filter((each) => each !== undo)),
  };
  keysOf.set(editor, keys);
  return keys;
}
