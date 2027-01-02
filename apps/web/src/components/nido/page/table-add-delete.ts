import { closeHistory } from "@tiptap/pm/history";
import type { EditorState } from "@tiptap/pm/state";
import { Selection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { around, type Dispatch } from "./table-rows";

/**
 * Replace the empty block with a table and put the cursor in the first cell. In a list item, insert
 * the table below the item's text. By default the insertion has its own undo step. Set `joins` to
 * undo it with the preceding edit.
 */
export function addTable(editor: Editor, joins = false): boolean {
  const added = editor
    .chain()
    .focus()
    .command(({ tr }) => {
      if (!joins) closeHistory(tr);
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
