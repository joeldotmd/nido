import { undo } from "@tiptap/pm/history";
import type { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageEditsSince } from "./page-edits";
import {
  at,
  cursor,
  editorOf,
  kinds,
  lockedCell,
  putCursor,
  rows,
  selectCells,
  tablePage,
} from "./table-test-helpers";
import {
  clearCells,
  rowActions,
  rowAt,
  runRowAction,
  type RowAction,
  type RowPlace,
} from "./table-rows";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(document = tablePage()) {
  editor = editorOf(document);
  return editor;
}

const place = (cursor: number) => (shown: Editor) => {
  const found = rowAt(shown.state, cursor);
  if (found === null) throw new Error("No row there");
  return found;
};

function run(shown: Editor, row: RowPlace, action: RowAction) {
  return runRowAction(shown.state, shown.view.dispatch, row, action);
}

const START = [
  ["H1", "H2"],
  ["11", "12"],
  ["21", "22"],
  ["31", "32"],
];

describe("a row's actions", () => {
  it("Insert row above: an empty row above, each cell aligned as its column, the cursor in it", () => {
    const shown = editing();
    putCursor(shown, at(shown, "22"));
    expect(run(shown, place(at(shown, "21"))(shown), "insert-above")).toBe(true);
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["", ""],
      ["21", "22"],
      ["31", "32"],
    ]);
    expect(kinds(shown)[2]).toEqual(["cell:-", "cell:right"]);
    expect(cursor(shown)).toEqual({ cell: "", row: 2, column: 1, offset: 0 });
  });

  it("Insert row below: an empty row below; the cursor goes to the first cell when it was outside the table", () => {
    const shown = editing();
    putCursor(shown, at(shown, "above"));
    run(shown, place(at(shown, "21"))(shown), "insert-below");
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["21", "22"],
      ["", ""],
      ["31", "32"],
    ]);
    expect(cursor(shown)).toEqual({ cell: "", row: 3, column: 0, offset: 0 });
  });

  it("Insert row below the header: an empty row of cells, not of headers", () => {
    const shown = editing();
    run(shown, place(at(shown, "H1"))(shown), "insert-below");
    expect(rows(shown)[1]).toEqual(["", ""]);
    expect(kinds(shown)[1]).toEqual(["cell:-", "cell:right"]);
  });

  it("Move row up and Move row down swap the row with its neighbor, and the cursor goes with it", () => {
    const shown = editing();
    putCursor(shown, at(shown, "21", true) + 1);
    run(shown, place(at(shown, "21"))(shown), "move-up");
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["21", "22"],
      ["11", "12"],
      ["31", "32"],
    ]);
    expect(cursor(shown)).toEqual({ cell: "21", row: 1, column: 0, offset: 1 });
    run(shown, place(at(shown, "21"))(shown), "move-down");
    run(shown, place(at(shown, "21"))(shown), "move-down");
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["31", "32"],
      ["21", "22"],
    ]);
    expect(cursor(shown)).toEqual({ cell: "21", row: 3, column: 0, offset: 1 });
  });

  it("Duplicate row: a copy right below, with its styles; of the header, a row of cells", () => {
    const shown = editing();
    run(shown, place(at(shown, "12"))(shown), "duplicate");
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["11", "12"],
      ["21", "22"],
      ["31", "32"],
    ]);
    expect(shown.state.doc.child(1).child(2).child(1).firstChild?.firstChild?.marks).toHaveLength(
      1,
    );
    expect(cursor(shown)).toEqual({ cell: "11", row: 2, column: 0, offset: 2 });
    run(shown, place(at(shown, "H1"))(shown), "duplicate");
    expect(rows(shown)[1]).toEqual(["H1", "H2"]);
    expect(kinds(shown)[1]).toEqual(["cell:-", "cell:right"]);
  });

  it("Clear contents: the row's cells emptied, the row kept", () => {
    const shown = editing();
    run(shown, place(at(shown, "21"))(shown), "clear");
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["", ""],
      ["31", "32"],
    ]);
    expect(kinds(shown)[2]).toEqual(["cell:-", "cell:right"]);
  });

  it("Delete row: the row gone, the cursor in the row that took its place, or the one above", () => {
    const shown = editing();
    putCursor(shown, at(shown, "22"));
    run(shown, place(at(shown, "21"))(shown), "delete");
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["31", "32"],
    ]);
    expect(cursor(shown)).toEqual({ cell: "32", row: 2, column: 1, offset: 2 });
    run(shown, place(at(shown, "31"))(shown), "delete");
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
    ]);
    expect(cursor(shown)).toEqual({ cell: "12", row: 1, column: 1, offset: 2 });
  });

  it("each action is one undo step, apart from the typing just before it", () => {
    const shown = editing();
    const actions: RowAction[] = [
      "insert-above",
      "insert-below",
      "move-up",
      "move-down",
      "duplicate",
      "clear",
      "delete",
    ];
    for (const action of actions) {
      putCursor(shown, at(shown, "21"));
      shown.commands.insertContent("x");
      const typed = shown.state.doc;
      run(shown, place(at(shown, "21x"))(shown), action);
      expect(shown.state.doc.eq(typed), action).toBe(false);
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(typed), action).toBe(true);
      undo(shown.state, shown.view.dispatch);
      expect(rows(shown), action).toEqual(START);
    }
  });

  it("is sent as the table's edit", () => {
    const shown = editing();
    const start = shown.state.doc;
    run(shown, place(at(shown, "21"))(shown), "move-up");
    run(shown, place(at(shown, "31"))(shown), "delete");
    const edits = JSON.stringify(pageEditsSince(start, shown.state.doc));
    expect(edits).toContain('"table"');
    expect(edits).not.toContain('"31"');
  });

  it("the header row offers only Insert row below, Duplicate row and Clear contents", () => {
    const shown = editing();
    expect(rowActions(shown.state, place(at(shown, "H1"))(shown))).toEqual({
      "insert-above": false,
      "insert-below": true,
      "move-up": false,
      "move-down": false,
      duplicate: true,
      clear: true,
      delete: false,
    });
    expect(run(shown, place(at(shown, "H1"))(shown), "delete")).toBe(false);
    expect(run(shown, place(at(shown, "H1"))(shown), "move-down")).toBe(false);
    expect(rows(shown)).toEqual(START);
  });

  it("the first row can't move up into the header, and the last can't move down", () => {
    const shown = editing();
    expect(rowActions(shown.state, place(at(shown, "11"))(shown))["move-up"]).toBe(false);
    expect(rowActions(shown.state, place(at(shown, "11"))(shown))["move-down"]).toBe(true);
    expect(rowActions(shown.state, place(at(shown, "31"))(shown))["move-down"]).toBe(false);
    expect(rowActions(shown.state, place(at(shown, "31"))(shown))["move-up"]).toBe(true);
    expect(run(shown, place(at(shown, "11"))(shown), "move-up")).toBe(false);
    expect(rows(shown)).toEqual(START);
  });

  it("a table Core can't save has no row actions", () => {
    const shown = editing(tablePage(false));
    const inside = lockedCell(shown);
    expect(rowAt(shown.state, inside)).toBeNull();
  });
});

describe("Clear contents for a cell", () => {
  it("empties the clicked cell and puts the cursor in it", () => {
    const shown = editing();
    expect(clearCells(shown.state, shown.view.dispatch, at(shown, "22"))).toBe(true);
    expect(rows(shown)[2]).toEqual(["21", ""]);
    expect(cursor(shown)).toEqual({ cell: "", row: 2, column: 1, offset: 0 });
    undo(shown.state, shown.view.dispatch);
    expect(rows(shown)).toEqual(START);
  });

  it("with cells selected around the clicked one, empties every selected cell", () => {
    const shown = editing();
    selectCells(shown, "11", "22");
    clearCells(shown.state, shown.view.dispatch, at(shown, "21"));
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["", ""],
      ["", ""],
      ["31", "32"],
    ]);
  });

  it("with cells selected elsewhere, empties only the clicked cell", () => {
    const shown = editing();
    selectCells(shown, "11", "12");
    clearCells(shown.state, shown.view.dispatch, at(shown, "32"));
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["21", "22"],
      ["31", ""],
    ]);
  });

  it("does nothing in a table Core can't save", () => {
    const shown = editing(tablePage(false));
    const inside = lockedCell(shown);
    expect(clearCells(shown.state, shown.view.dispatch, inside)).toBe(false);
  });
});

/** Presses Tab with the cursor at `position`, through the view's own key handling. */
const tabAt = (shown: Editor, position: number) => {
  putCursor(shown, position);
  const event = new KeyboardEvent("keydown", { key: "Tab" });
  return shown.view.someProp("handleKeyDown", (handle) => handle(shown.view, event)) === true;
};

describe("Tab in a table's last cell", () => {
  it("adds a row below, each cell aligned as its column, with the cursor in its first cell", () => {
    const shown = editing();
    expect(tabAt(shown, at(shown, "32"))).toBe(true);
    expect(rows(shown)).toEqual([...START, ["", ""]]);
    expect(kinds(shown)[4]).toEqual(["cell:-", "cell:right"]);
    expect(cursor(shown)).toEqual({ cell: "", row: 4, column: 0, offset: 0 });
    undo(shown.state, shown.view.dispatch);
    expect(rows(shown)).toEqual(START);
  });

  it("in any other cell, goes to the next cell and adds nothing", () => {
    const shown = editing();
    tabAt(shown, at(shown, "31"));
    expect(rows(shown)).toEqual(START);
    expect(cursor(shown)).toMatchObject({ cell: "32", row: 3, column: 1 });
  });
});
