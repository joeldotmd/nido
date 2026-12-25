import { closeHistory } from "@tiptap/pm/history";
import type { EditorState } from "@tiptap/pm/state";
import { Selection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { around, type Dispatch } from "./table-rows";

/**
 * Adds a table in place of the cursor's empty block and puts the cursor in its first cell. In a
 * list item it goes under the item's line. It's an undo step of its own, apart from typing before
 * and after.
 */
export function addTable(editor: Editor): boolean {
  const added = editor
    .chain()
    .focus()
    .command(({ tr }) => {
      closeHistory(tr);
      return true;
    })
    .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
    .run();
  if (added) editor.view.dispatch(closeHistory(editor.state.tr));
  return added;
}

/**
 * Deletes the table around `position` as one undo step, if Core can save it. The cursor goes to the
 * block after it, or else the one before. Without `dispatch`, it only says whether it could.
 */
export function deleteTable(state: EditorState, dispatch: Dispatch, position: number): boolean {
  const found = around(state, position);
  if (found === null) return false;
  if (dispatch === undefined) return true;
  const table = state.doc.nodeAt(found.table)!;
  const transaction = closeHistory(state.tr).delete(found.table, found.table + table.nodeSize);
  const $place = transaction.doc.resolve(transaction.mapping.map(found.table));
  transaction.setSelection(
    Selection.findFrom($place, 1, true) ??
      Selection.findFrom($place, -1, true) ??
      Selection.atStart(transaction.doc),
  );
  dispatch(transaction.scrollIntoView());
  return true;
}
