import type { MoveBlocksAnswer } from "@nido/core/content-contract";
import type { Editor } from "@tiptap/react";
import { moveBlocks } from "@/api/move-blocks";
import type { BlockTarget } from "../move/MoveToDialog";
import { pickBlocks, pickedBlocks } from "./block-handle";
import { showFailed, showMoved, showNotMoved } from "./move-block-messages";
import { BLOCK_CHANGED, IN_BOTH, NOT_SAVED_YET, notMoved } from "./move-block-sentences";
import { savedBlock, savedBlockNow } from "./saved-block";
import { undoBlockMove, undoWithKeys } from "./undo-block-move";
import { pageSaveQueues, type PageSaving } from "./use-page-saving";

/** Distinguish a missing selection from a page that hasn't finished saving. */
export const notInFile = (editor: Editor) =>
  editor.isDestroyed || pickedBlocks(editor.state) !== null ? NOT_SAVED_YET : BLOCK_CHANGED;

/**
 * Save pending edits, then move the block between saves and reload the source page. Open uses the
 * destination page path returned by the API.
 */
export async function moveBlock(
  editor: Editor,
  saving: PageSaving,
  { place, asNewPage, name }: BlockTarget,
  onOpen: (path: string) => void,
): Promise<void> {
  const { target, name: pageName, readAgain } = saving;
  try {
    const queue = pageSaveQueues.get(target);
    const answer = await savedBlock(editor, target).then((saved) =>
      saved === null || !queue
        ? null
        : queue.between(async (): Promise<MoveBlocksAnswer | null> => {
            // Recheck the selection because more edits may have arrived while waiting for the save
            // queue.
            const now = savedBlockNow(editor, queue);
            if (now === null) return null;
            const from = { path: target.path, seen: null, id: target.id };
            const { revision, blocks } = now;
            return moveBlocks(target.nestId, { from, to: place }, { revision, blocks, asNewPage });
          }),
    );
    if (answer === null) {
      showNotMoved(notInFile(editor));
      return;
    }
    const refusal = notMoved(answer, pageName, { name, asNewPage });
    if (refusal !== null) showNotMoved(refusal);
    if (answer.status === "moved") {
      const { changeId, targets } = answer;
      const open = () => onOpen(targets[0]?.path ?? place.path);
      if (changeId === null) showMoved(name, open, null);
      else {
        const undo = () => void undoBlockMove(saving, changeId, name);
        const closeMessage = showMoved(name, open, () => {
          stopKeys();
          undo();
        });
        const stopKeys = undoWithKeys(editor, () => {
          closeMessage();
          undo();
        });
      }
    } else if (answer.status === "in-both") showNotMoved(IN_BOTH);
    readAgain();
  } catch (error) {
    showFailed(error);
    // Reload the page. Core may have moved the block even if the response never arrived.
    readAgain();
  } finally {
    if (!editor.isDestroyed) editor.view.dispatch(pickBlocks(editor.state, null));
  }
}
