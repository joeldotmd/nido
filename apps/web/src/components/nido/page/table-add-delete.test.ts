import { redo, undo } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { addTable, deleteTable } from "./table-add-delete";
import {
  at,
  cursor,
  editorOf,
  kinds,
  lockedCell,
  putCursor,
  rows,
  tablePage,
} from "./table-test-helpers";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(document = tablePage()) {
  editor = editorOf(document);
  return editor;
}

/** The Page's blocks, by type, with their text; a table as "table". */
function blocks(shown: Editor): string[] {
  const found: string[] = [];
  shown.state.doc.forEach((node) => {
    found.push(node.type.name === "paragraph" ? `p:${node.textContent}` : node.type.name);
  });
  return found;
}

/** Puts the cursor in a new empty paragraph after the one holding `needle`. */
function emptyLineAfter(shown: Editor, needle: string) {
  const $after = shown.state.doc.resolve(at(shown, needle));
  const place = $after.after();
  const transaction = shown.state.tr.insert(place, shown.schema.nodes.paragraph!.create());
  transaction.setSelection(TextSelection.create(transaction.doc, place + 1));
  shown.view.dispatch(transaction);
}

const NEW_TABLE = [
  ["", "", ""],
  ["", "", ""],
  ["", "", ""],
];

describe("addTable", () => {
  it("in an empty block: 3 columns, a header row and 2 rows in the block's place, the cursor in the first cell", () => {
    const shown = editing();
    emptyLineAfter(shown, "above");
    expect(addTable(shown)).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "table", "table", "p:below"]);
    expect(kinds(shown).slice(0, 3)).toEqual([
      ["header:-", "header:-", "header:-"],
      ["cell:-", "cell:-", "cell:-"],
      ["cell:-", "cell:-", "cell:-"],
    ]);
    expect(rows(shown).slice(0, 3)).toEqual(NEW_TABLE);
    expect(cursor(shown)).toEqual({ cell: "", row: 0, column: 0, offset: 0 });
  });

  it("at the Page's end: the table is the last block, the cursor in its first cell", () => {
    const shown = editing();
    emptyLineAfter(shown, "below");
    expect(addTable(shown)).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "table", "p:below", "table"]);
    expect(cursor(shown)).toEqual({ cell: "", row: 0, column: 0, offset: 0 });
  });

  it("inside a list item: the table goes in the item, under its empty line", () => {
    const shown = editing();
    shown.commands.setContent("<ul><li><p>one</p></li><li><p></p></li></ul>");
    const inEmpty = at(shown, "one") + 4;
    putCursor(shown, inEmpty);
    expect(addTable(shown)).toBe(true);
    const list = shown.state.doc.firstChild!;
    expect(list.childCount).toBe(2);
    const item = list.child(1);
    expect(item.childCount).toBe(2);
    expect(item.child(0).type.name).toBe("paragraph");
    expect(item.child(1).type.name).toBe("table");
    expect(rows(shown)).toEqual(NEW_TABLE);
    expect(cursor(shown)).toEqual({ cell: "", row: 0, column: 0, offset: 0 });
  });

  it("one undo takes it away and gives back the empty block; redo brings it back", () => {
    const shown = editing();
    emptyLineAfter(shown, "above");
    addTable(shown);
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "p:", "table", "p:below"]);
    expect(redo(shown.state, shown.view.dispatch)).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "table", "table", "p:below"]);
  });

  it("typing in it at once is an undo step of its own: the first undo takes only the typing", () => {
    const shown = editing();
    emptyLineAfter(shown, "above");
    addTable(shown);
    shown.view.dispatch(shown.state.tr.insertText("Fast"));
    expect(rows(shown)[0]).toEqual(["Fast", "", ""]);
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "table", "table", "p:below"]);
    expect(rows(shown).slice(0, 3)).toEqual(NEW_TABLE);
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "p:", "table", "p:below"]);
  });
});

describe("deleteTable", () => {
  it("takes the whole table away; the cursor goes to the start of the block after it", () => {
    const shown = editing();
    expect(deleteTable(shown.state, shown.view.dispatch, at(shown, "22"))).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "p:below"]);
    const { $from } = shown.state.selection;
    expect($from.parent.textContent).toBe("below");
    expect($from.parentOffset).toBe(0);
  });

  it("the Page's last table: the cursor goes to the end of the block before it", () => {
    const shown = editing();
    shown.commands.setContent(
      "<p>above</p><table><tr><th><p>H</p></th></tr><tr><td><p>1</p></td></tr></table>",
    );
    expect(deleteTable(shown.state, shown.view.dispatch, at(shown, "1"))).toBe(true);
    expect(blocks(shown)).toEqual(["p:above"]);
    const { $from } = shown.state.selection;
    expect($from.parent.textContent).toBe("above");
    expect($from.parentOffset).toBe(5);
  });

  it("a Page with only the table keeps an empty block to type in", () => {
    const shown = editing();
    shown.commands.setContent(
      "<table><tr><th><p>H</p></th></tr><tr><td><p>1</p></td></tr></table>",
    );
    expect(deleteTable(shown.state, shown.view.dispatch, at(shown, "1"))).toBe(true);
    expect(blocks(shown)).toEqual(["p:"]);
    expect(shown.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("one undo brings the table back, every cell as it was, the cursor in the cell it was in", () => {
    const shown = editing();
    const before = rows(shown);
    putCursor(shown, at(shown, "22"));
    deleteTable(shown.state, shown.view.dispatch, at(shown, "22"));
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "table", "p:below"]);
    expect(rows(shown)).toEqual(before);
    expect(cursor(shown)).toMatchObject({ cell: "22", row: 2, column: 1 });
  });

  it("does nothing outside a table, or in a table Core can't save", () => {
    const outside = editing();
    expect(deleteTable(outside.state, outside.view.dispatch, at(outside, "above"))).toBe(false);
    outside.destroy();
    const shown = editing(tablePage(false));
    expect(deleteTable(shown.state, shown.view.dispatch, lockedCell(shown))).toBe(false);
    expect(blocks(shown)).toEqual(["p:above", "table", "p:below"]);
  });

  it("without dispatch it only says whether it could", () => {
    const shown = editing();
    expect(deleteTable(shown.state, undefined, at(shown, "22"))).toBe(true);
    expect(blocks(shown)).toEqual(["p:above", "table", "p:below"]);
  });
});
