import type { EditorState, Transaction } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import type { Editor } from "@tiptap/react";
import { FROM_CORE } from "./page-typing";
import type { ColumnPlace } from "./table-columns";
import { around, type RowPlace } from "./table-rows";

/** The cell a phone's table actions are for, and whether its row's and column's handles show. */
export type PhoneTablePlace = {
  /** The cell's place. */
  cell: number;
  row: RowPlace;
  column: ColumnPlace;
  /** None while text or cells are selected, so nothing sits beside the selection's own handles. */
  handles: boolean;
};

/**
 * The cell with the cursor, or where a selection of words or cells ends, in a table Core can save.
 * Null anywhere else, and for a selection of words that leaves its line in the cell.
 */
export function phoneTableAt(state: EditorState): PhoneTablePlace | null {
  const { selection } = state;
  let inside: number;
  if (selection instanceof CellSelection) inside = selection.$headCell.pos + 1;
  else if (selection.$from.sameParent(selection.$to)) inside = selection.from;
  else return null;
  const found = around(state, inside);
  if (found === null) return null;
  return {
    cell: found.cell,
    row: { table: found.table, row: found.row },
    column: { table: found.table, column: found.column },
    handles: selection.empty,
  };
}

/** The side of a phone's handle's tap area that reaches away from the table. */
export const PHONE_TAP = 44;
/** A handle as drawn, as on desktop: its long and short sides, and its gap to the table. */
const LONG = 26;
const SHORT = 18;
const GAP = 4;

export type Box = { left: number; top: number; width: number; height: number };
type Edges = { left: number; top: number; right: number; bottom: number };

/**
 * The row's handle, drawn in the margin beside the row's middle. Its tap area is the whole margin
 * from `edge`, the Page's left edge, to the table, 44px tall. `table` is the table's box as shown,
 * which stays put while the table scrolls sideways.
 */
export function phoneRowHandle(
  table: Edges,
  row: { top: number; bottom: number },
  edge: number,
): { area: Box; handle: Box } {
  const middle = (row.top + row.bottom) / 2;
  return {
    area: { left: edge, top: middle - PHONE_TAP / 2, width: table.left - edge, height: PHONE_TAP },
    handle: { left: table.left - SHORT - GAP, top: middle - LONG / 2, width: SHORT, height: LONG },
  };
}

/**
 * The column's handle, drawn above the column's middle, with a 44px-wide tap area in the gap above
 * the table. It moves with its column as the table scrolls sideways, and is null once the column's
 * middle leaves the table's box.
 */
export function phoneColumnHandle(
  table: Edges,
  column: { left: number; right: number },
): { area: Box; handle: Box } | null {
  const middle = (column.left + column.right) / 2;
  if (middle < table.left || middle > table.right) return null;
  return {
    area: {
      left: middle - PHONE_TAP / 2,
      top: table.top - SHORT - GAP - GAP,
      width: PHONE_TAP,
      height: SHORT + GAP + GAP,
    },
    handle: { left: middle - LONG / 2, top: table.top - SHORT - GAP, width: LONG, height: SHORT },
  };
}

/**
 * Which of a phone's table menus is open: the row's, the column's, or "Table"'s, with "Row" or
 * "Column" open in it.
 */
export type PhoneTableMenu = {
  kind: "row" | "column" | "table";
  /** In "Table"'s menu, the group open in place, if any. */
  group: "row" | "column" | null;
};

/** The open menu, shared between the bar's "Table" button, the handles and the menu drawn. */
export class PhoneTableMenuStore {
  state: PhoneTableMenu | null = null;
  private listeners = new Set<() => void>();

  set(state: PhoneTableMenu | null) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly current = () => this.state;
}

const stores = new WeakMap<Editor, PhoneTableMenuStore>();

/** The phone's table menu of `editor`'s Page. */
export function phoneTableMenuOf(editor: Editor): PhoneTableMenuStore {
  let store = stores.get(editor);
  if (!store) {
    store = new PhoneTableMenuStore();
    stores.set(editor, store);
  }
  return store;
}

/** Opens the `kind` menu, or closes it when it's the one open. */
export function togglePhoneTableMenu(editor: Editor, kind: PhoneTableMenu["kind"]) {
  const store = phoneTableMenuOf(editor);
  store.set(store.state?.kind === kind ? null : { kind, group: null });
}

/** In "Table"'s menu, opens `group` in place, closing the other, or closes it when it's open. */
export function togglePhoneTableGroup(editor: Editor, group: "row" | "column") {
  const store = phoneTableMenuOf(editor);
  if (store.state?.kind !== "table") return;
  store.set({ kind: "table", group: store.state.group === group ? null : group });
}

/**
 * An edit or a cursor move closes an open menu. Core's own change after a save doesn't, because it
 * leaves the cursor where it was.
 */
export const closesPhoneTableMenu = (transaction: Transaction) =>
  (transaction.docChanged || transaction.selectionSet) && transaction.getMeta(FROM_CORE) !== true;

export function closePhoneTableMenu(editor: Editor) {
  const store = phoneTableMenuOf(editor);
  if (store.state !== null) store.set(null);
}
