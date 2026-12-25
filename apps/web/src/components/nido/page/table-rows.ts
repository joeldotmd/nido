import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CellSelection, deleteCellSelection } from "@tiptap/pm/tables";
import { isSentAsRead } from "./tiptap-to-page-blocks";

export type Dispatch = ((transaction: Transaction) => void) | undefined;

/** A row of a table Core can save: the table's place, and the row's index, the header being 0. */
export type RowPlace = { table: number; row: number };

export type RowAction =
  "insert-above" | "insert-below" | "move-up" | "move-down" | "duplicate" | "clear" | "delete";

/** The table, row and cell around `position`, in a table Core can save. */
export function around(state: EditorState, position: number) {
  const $place = state.doc.resolve(position);
  for (let depth = $place.depth; depth > 0; depth--) {
    const table = $place.node(depth);
    if (table.type.spec.tableRole !== "table") continue;
    if (isSentAsRead(table) || $place.depth < depth + 2) return null;
    return {
      table: $place.before(depth),
      row: $place.index(depth),
      column: $place.index(depth + 1),
      cell: $place.before(depth + 2),
    };
  }
  return null;
}

/** The row around `position`, in a table Core can save. */
export function rowAt(state: EditorState, position: number): RowPlace | null {
  const found = around(state, position);
  return found === null ? null : { table: found.table, row: found.row };
}

/** The table at `place`, if it's still one Core can save. */
function tableAt(doc: ProseMirrorNode, place: RowPlace): ProseMirrorNode | null {
  const table = doc.nodeAt(place.table);
  if (table === null || table.type.spec.tableRole !== "table" || isSentAsRead(table)) return null;
  return place.row < table.childCount ? table : null;
}

/**
 * The header stays the first row, as Markdown has it: nothing goes above it, it can't move or be
 * deleted, and the row below it can't move up.
 */
export function rowActions(state: EditorState, place: RowPlace): Record<RowAction, boolean> {
  const table = tableAt(state.doc, place);
  const body = table !== null && place.row > 0;
  return {
    "insert-above": body,
    "insert-below": table !== null,
    "move-up": body && place.row > 1,
    "move-down": body && table !== null && place.row < table.childCount - 1,
    duplicate: table !== null,
    clear: table !== null,
    delete: body,
  };
}

/** Where row `index` of the table at `tablePlace` starts. */
export function rowStart(table: ProseMirrorNode, tablePlace: number, index: number): number {
  let start = tablePlace + 1;
  for (let row = 0; row < index; row++) start += table.child(row).nodeSize;
  return start;
}

/** A row of cells, never headers, with `like`'s alignments and, with `content`, its cells' text. */
function bodyRow(like: ProseMirrorNode, content: boolean): ProseMirrorNode {
  const { schema } = like.type;
  const cells: ProseMirrorNode[] = [];
  like.forEach((cell) => {
    const attrs = { ...cell.attrs };
    cells.push(
      content
        ? schema.nodes.tableCell!.create(attrs, cell.content)
        : schema.nodes.tableCell!.createAndFill(attrs)!,
    );
  });
  return like.type.create(like.attrs, cells);
}

/** Puts the cursor in row `row`, column `column`, at `offset` or at the end of the cell's text. */
export function cursorIn(
  transaction: Transaction,
  tablePlace: number,
  row: number,
  column: number,
  offset?: number,
) {
  const table = transaction.doc.nodeAt(tablePlace)!;
  const shown = table.child(row);
  let cellStart = rowStart(table, tablePlace, row) + 1;
  const last = Math.min(column, shown.childCount - 1);
  for (let index = 0; index < last; index++) cellStart += shown.child(index).nodeSize;
  const paragraph = shown.child(last).firstChild!;
  const inText = Math.min(offset ?? paragraph.content.size, paragraph.content.size);
  transaction.setSelection(TextSelection.create(transaction.doc, cellStart + 2 + inText));
}

/** An empty row added as row `index` of the table at `tablePlace`, aligned as the row before it. */
function addEmptyRow(transaction: Transaction, tablePlace: number, index: number) {
  const table = transaction.doc.nodeAt(tablePlace)!;
  const like = table.child(Math.max(0, index - 1));
  transaction.insert(rowStart(table, tablePlace, index), bodyRow(like, false));
}

/**
 * Runs a row's action as one undo step, or returns false when it isn't offered. The cursor ends in
 * the row the action leaves, in the column it was in, and keeps its place in the text when its own
 * row moves. From outside the table it goes to the row's first cell.
 */
export function runRowAction(
  state: EditorState,
  dispatch: Dispatch,
  place: RowPlace,
  action: RowAction,
): boolean {
  if (!rowActions(state, place)[action]) return false;
  if (dispatch === undefined) return true;
  const table = tableAt(state.doc, place)!;
  const row = table.child(place.row);
  const start = rowStart(table, place.table, place.row);
  const { $from } = state.selection;
  const cursor = around(state, $from.pos);
  const inTable = cursor !== null && cursor.table === place.table;
  const column = inTable ? cursor.column : 0;
  const offset = inTable && cursor.row === place.row ? $from.parentOffset : undefined;
  const transaction = state.tr;
  let target = place.row;
  switch (action) {
    case "insert-above":
      transaction.insert(start, bodyRow(row, false));
      break;
    case "insert-below":
      transaction.insert(start + row.nodeSize, bodyRow(row, false));
      target += 1;
      break;
    case "move-up":
    case "move-down": {
      const other = action === "move-up" ? place.row - 1 : place.row + 1;
      const first = Math.min(place.row, other);
      const from = rowStart(table, place.table, first);
      const upper = table.child(first);
      const lower = table.child(first + 1);
      transaction.replaceWith(from, from + upper.nodeSize + lower.nodeSize, [lower, upper]);
      target = other;
      break;
    }
    case "duplicate":
      transaction.insert(start + row.nodeSize, bodyRow(row, true));
      target += 1;
      break;
    case "clear":
      transaction.replaceWith(start, start + row.nodeSize, emptied(row));
      break;
    case "delete":
      transaction.delete(start, start + row.nodeSize);
      target = Math.min(place.row, table.childCount - 2);
      break;
  }
  const keepOffset = action === "move-up" || action === "move-down" ? offset : undefined;
  cursorIn(transaction, place.table, target, column, keepOffset);
  dispatch(closeHistory(transaction).scrollIntoView());
  return true;
}

/** `row` with each cell emptied, keeping its kind and alignment. */
function emptied(row: ProseMirrorNode): ProseMirrorNode {
  const cells: ProseMirrorNode[] = [];
  row.forEach((cell) => cells.push(cell.type.createAndFill(cell.attrs)!));
  return row.type.create(row.attrs, cells);
}

/**
 * Empties the cell at `position` and leaves the cursor in it. When that cell is among cells
 * selected as cells, it empties them all. One undo step. False outside a table Core can save.
 */
export function clearCells(state: EditorState, dispatch: Dispatch, position: number): boolean {
  const found = around(state, position);
  if (found === null) return false;
  if (dispatch === undefined) return true;
  const { selection } = state;
  if (selection instanceof CellSelection) {
    let inside = false;
    selection.forEachCell((_cell, cellPlace) => void (inside ||= cellPlace === found.cell));
    if (inside) {
      return deleteCellSelection(state, (transaction) =>
        dispatch(closeHistory(transaction).scrollIntoView()),
      );
    }
  }
  const cell = state.doc.nodeAt(found.cell)!;
  const transaction = state.tr.replaceWith(
    found.cell,
    found.cell + cell.nodeSize,
    cell.type.createAndFill(cell.attrs)!,
  );
  transaction.setSelection(TextSelection.create(transaction.doc, found.cell + 2));
  dispatch(closeHistory(transaction).scrollIntoView());
  return true;
}

/**
 * Tab in a table's last cell adds a row below, aligned as its columns, with the cursor in its first
 * cell, in one undo step. False anywhere else, where the editor kit's Tab moves to the next cell.
 */
export function tabInLastCell(state: EditorState, dispatch: Dispatch): boolean {
  const { selection } = state;
  if (selection instanceof CellSelection) return false;
  const found = around(state, selection.$from.pos);
  if (found === null || !selection.$from.sameParent(selection.$to)) return false;
  const table = state.doc.nodeAt(found.table)!;
  const last = found.row === table.childCount - 1;
  if (!last || found.column !== table.child(found.row).childCount - 1) return false;
  if (dispatch === undefined) return true;
  const transaction = state.tr;
  addEmptyRow(transaction, found.table, table.childCount);
  cursorIn(transaction, found.table, table.childCount, 0);
  dispatch(closeHistory(transaction).scrollIntoView());
  return true;
}
