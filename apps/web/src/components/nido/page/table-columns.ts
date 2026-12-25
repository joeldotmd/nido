import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { isSentAsRead } from "./tiptap-to-page-blocks";
import { around, cursorIn, rowStart, type Dispatch } from "./table-rows";

/** A column of a table Core can save: the table's place, and the column's index. */
export type ColumnPlace = { table: number; column: number };

export type ColumnAction =
  "insert-left" | "insert-right" | "move-left" | "move-right" | "duplicate" | "clear" | "delete";

/** A column's alignment, as Markdown's alignment line holds it. */
export type ColumnAlignment = "left" | "center" | "right";

/** The column around `position`, in a table Core can save. */
export function columnAt(state: EditorState, position: number): ColumnPlace | null {
  const found = around(state, position);
  return found === null ? null : { table: found.table, column: found.column };
}

/** The table at `place`, if it's still one Core can save and has that column. */
function tableAt(doc: ProseMirrorNode, place: ColumnPlace): ProseMirrorNode | null {
  const table = doc.nodeAt(place.table);
  if (table === null || table.type.spec.tableRole !== "table" || isSentAsRead(table)) return null;
  return place.column < (table.firstChild?.childCount ?? 0) ? table : null;
}

/**
 * The first column doesn't move left, the last doesn't move right, and the last one left can't be
 * deleted, because Markdown needs a column.
 */
export function columnActions(
  state: EditorState,
  place: ColumnPlace,
): Record<ColumnAction, boolean> {
  const table = tableAt(state.doc, place);
  const columns = table?.firstChild?.childCount ?? 0;
  const shown = table !== null;
  return {
    "insert-left": shown,
    "insert-right": shown,
    "move-left": shown && place.column > 0,
    "move-right": shown && place.column < columns - 1,
    duplicate: shown,
    clear: shown,
    delete: shown && columns > 1,
  };
}

/** The column's alignment, as its header cell holds it; null for none. */
export function columnAlignment(state: EditorState, place: ColumnPlace): ColumnAlignment | null {
  const align: unknown = tableAt(state.doc, place)?.firstChild?.child(place.column).attrs.align;
  return align === "left" || align === "center" || align === "right" ? align : null;
}

/** Where cell `column` of row `row` starts; for the row's cell count, where its last cell ends. */
function cellStart(table: ProseMirrorNode, tablePlace: number, row: number, column: number) {
  const shown = table.child(row);
  let start = rowStart(table, tablePlace, row) + 1;
  for (let index = 0; index < column; index++) start += shown.child(index).nodeSize;
  return start;
}

/**
 * Runs `change` on each row, from the last up, so each row's places in the start table still hold
 * when it runs.
 */
function eachRowUp(table: ProseMirrorNode, change: (row: ProseMirrorNode, index: number) => void) {
  for (let index = table.childCount - 1; index >= 0; index--) change(table.child(index), index);
}

/**
 * Runs a column's action as one undo step, or returns false when it isn't offered. The cursor ends
 * in the column the action leaves, in the row it was in, and keeps its place in the text when its
 * own column moves. From outside the table it goes to the header's end. A new column has no
 * alignment.
 */
export function runColumnAction(
  state: EditorState,
  dispatch: Dispatch,
  place: ColumnPlace,
  action: ColumnAction,
): boolean {
  if (!columnActions(state, place)[action]) return false;
  if (dispatch === undefined) return true;
  const table = tableAt(state.doc, place)!;
  const at = (row: number, column: number) => cellStart(table, place.table, row, column);
  const { column } = place;
  const { $from } = state.selection;
  const cursor = around(state, $from.pos);
  const inTable = cursor !== null && cursor.table === place.table;
  const row = inTable ? cursor.row : 0;
  const offset = inTable && cursor.column === column ? $from.parentOffset : undefined;
  const transaction = state.tr;
  let target = column;
  switch (action) {
    case "insert-left":
    case "insert-right": {
      const index = action === "insert-left" ? column : column + 1;
      eachRowUp(table, (shown, rowIndex) => {
        const like = shown.child(Math.min(column, shown.childCount - 1));
        transaction.insert(
          at(rowIndex, Math.min(index, shown.childCount)),
          like.type.createAndFill()!,
        );
      });
      target = index;
      break;
    }
    case "move-left":
    case "move-right": {
      const other = action === "move-left" ? column - 1 : column + 1;
      const first = Math.min(column, other);
      eachRowUp(table, (shown, rowIndex) => {
        if (first + 1 >= shown.childCount) return;
        transaction.replaceWith(at(rowIndex, first), at(rowIndex, first + 2), [
          shown.child(first + 1),
          shown.child(first),
        ]);
      });
      target = other;
      break;
    }
    case "duplicate":
      eachRowUp(table, (shown, rowIndex) => {
        if (column >= shown.childCount) return;
        transaction.insert(at(rowIndex, column + 1), shown.child(column));
      });
      target = column + 1;
      break;
    case "clear":
      eachRowUp(table, (shown, rowIndex) => {
        if (column >= shown.childCount) return;
        const cell = shown.child(column);
        transaction.replaceWith(
          at(rowIndex, column),
          at(rowIndex, column + 1),
          cell.type.createAndFill(cell.attrs)!,
        );
      });
      break;
    case "delete":
      eachRowUp(table, (shown, rowIndex) => {
        if (column >= shown.childCount) return;
        transaction.delete(at(rowIndex, column), at(rowIndex, column + 1));
      });
      target = Math.min(column, table.child(0).childCount - 2);
      break;
  }
  const keepOffset = action === "move-left" || action === "move-right" ? offset : undefined;
  cursorIn(transaction, place.table, row, target, keepOffset);
  dispatch(closeHistory(transaction).scrollIntoView());
  return true;
}

/**
 * Aligns the column's cells, header too, in one undo step without moving the cursor. The alignment
 * it already has changes nothing. False when the column is gone or Core can't save the table.
 */
export function alignColumn(
  state: EditorState,
  dispatch: Dispatch,
  place: ColumnPlace,
  align: ColumnAlignment,
): boolean {
  const table = tableAt(state.doc, place);
  if (table === null) return false;
  if (dispatch === undefined) return true;
  const transaction: Transaction = state.tr;
  eachRowUp(table, (shown, rowIndex) => {
    const cell = shown.maybeChild(place.column);
    if (cell === null || cell.attrs.align === align) return;
    const start = cellStart(table, place.table, rowIndex, place.column);
    transaction.setNodeMarkup(start, undefined, { ...cell.attrs, align });
  });
  if (transaction.docChanged) dispatch(closeHistory(transaction));
  return true;
}
