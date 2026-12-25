import { undo, undoDepth } from "@tiptap/pm/history";
import type { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageEditsSince } from "./page-edits";
import {
  alignColumn,
  columnActions,
  columnAlignment,
  columnAt,
  runColumnAction,
  type ColumnAction,
  type ColumnPlace,
} from "./table-columns";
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

const column = (shown: Editor, needle: string): ColumnPlace => {
  const found = columnAt(shown.state, at(shown, needle));
  if (found === null) throw new Error("No column there");
  return found;
};

const run = (shown: Editor, needle: string, action: ColumnAction) =>
  runColumnAction(shown.state, shown.view.dispatch, column(shown, needle), action);

const START = [
  ["H1", "H2"],
  ["11", "12"],
  ["21", "22"],
  ["31", "32"],
];

describe("a column's actions", () => {
  it("Insert column left: an empty column, a header in the header row, the cursor in it", () => {
    const shown = editing();
    putCursor(shown, at(shown, "22"));
    expect(run(shown, "12", "insert-left")).toBe(true);
    expect(rows(shown)).toEqual([
      ["H1", "", "H2"],
      ["11", "", "12"],
      ["21", "", "22"],
      ["31", "", "32"],
    ]);
    expect(kinds(shown)[0]).toEqual(["header:-", "header:-", "header:right"]);
    expect(kinds(shown)[1]).toEqual(["cell:-", "cell:-", "cell:right"]);
    expect(cursor(shown)).toEqual({ cell: "", row: 2, column: 1, offset: 0 });
  });

  it("Insert column right: an empty column; the cursor goes to the header when it was outside the table", () => {
    const shown = editing();
    putCursor(shown, at(shown, "above"));
    run(shown, "11", "insert-right");
    expect(rows(shown)).toEqual([
      ["H1", "", "H2"],
      ["11", "", "12"],
      ["21", "", "22"],
      ["31", "", "32"],
    ]);
    expect(cursor(shown)).toEqual({ cell: "", row: 0, column: 1, offset: 0 });
  });

  it("Move column left and right swap it with its neighbor, alignment and all, and the cursor goes with it", () => {
    const shown = editing();
    putCursor(shown, at(shown, "21", true) + 1);
    run(shown, "21", "move-right");
    expect(rows(shown)).toEqual([
      ["H2", "H1"],
      ["12", "11"],
      ["22", "21"],
      ["32", "31"],
    ]);
    expect(kinds(shown)[0]).toEqual(["header:right", "header:-"]);
    expect(kinds(shown)[3]).toEqual(["cell:right", "cell:-"]);
    expect(cursor(shown)).toEqual({ cell: "21", row: 2, column: 1, offset: 1 });
    run(shown, "21", "move-left");
    expect(rows(shown)).toEqual(START);
    expect(cursor(shown)).toEqual({ cell: "21", row: 2, column: 0, offset: 1 });
  });

  it("Duplicate column: a copy to its right, with its alignment and styles", () => {
    const shown = editing();
    putCursor(shown, at(shown, "32"));
    run(shown, "12", "duplicate");
    expect(rows(shown)).toEqual([
      ["H1", "H2", "H2"],
      ["11", "12", "12"],
      ["21", "22", "22"],
      ["31", "32", "32"],
    ]);
    expect(kinds(shown)[0]).toEqual(["header:-", "header:right", "header:right"]);
    expect(kinds(shown)[1]).toEqual(["cell:-", "cell:right", "cell:right"]);
    expect(shown.state.doc.child(1).child(1).child(2).firstChild?.firstChild?.marks).toHaveLength(
      1,
    );
    expect(cursor(shown)).toEqual({ cell: "32", row: 3, column: 2, offset: 2 });
  });

  it("Clear contents: the column's cells emptied, its header too, the column and its alignment kept", () => {
    const shown = editing();
    run(shown, "12", "clear");
    expect(rows(shown)).toEqual([
      ["H1", ""],
      ["11", ""],
      ["21", ""],
      ["31", ""],
    ]);
    expect(kinds(shown)[0]).toEqual(["header:-", "header:right"]);
  });

  it("Delete column: the column gone, the cursor in the column that took its place, or the one left of it", () => {
    const shown = editing();
    putCursor(shown, at(shown, "22"));
    run(shown, "21", "delete");
    expect(rows(shown)).toEqual([["H2"], ["12"], ["22"], ["32"]]);
    expect(kinds(shown)[0]).toEqual(["header:right"]);
    expect(cursor(shown)).toEqual({ cell: "22", row: 2, column: 0, offset: 2 });

    shown.destroy();
    const wider = editing();
    putCursor(wider, at(wider, "21"));
    run(wider, "22", "delete");
    expect(rows(wider)).toEqual([["H1"], ["11"], ["21"], ["31"]]);
    expect(cursor(wider)).toEqual({ cell: "21", row: 2, column: 0, offset: 2 });
  });

  it("each action is one undo step, apart from the typing just before it", () => {
    const shown = editing();
    const actions: ColumnAction[] = [
      "insert-left",
      "insert-right",
      "move-left",
      "move-right",
      "duplicate",
      "clear",
      "delete",
    ];
    for (const action of actions) {
      putCursor(shown, at(shown, "22"));
      shown.commands.insertContent("x");
      const typed = shown.state.doc;
      // Move left needs a column to its left: the second column's.
      run(shown, action === "move-left" ? "22x" : "21", action);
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
    run(shown, "21", "move-right");
    run(shown, "12", "delete");
    const edits = JSON.stringify(pageEditsSince(start, shown.state.doc));
    expect(edits).toContain('"table"');
    expect(edits).not.toContain('"12"');
  });

  it("the first column doesn't move left, the last doesn't move right, and the only one isn't deleted", () => {
    const shown = editing();
    expect(columnActions(shown.state, column(shown, "11"))).toEqual({
      "insert-left": true,
      "insert-right": true,
      "move-left": false,
      "move-right": true,
      duplicate: true,
      clear: true,
      delete: true,
    });
    expect(columnActions(shown.state, column(shown, "12"))["move-right"]).toBe(false);
    expect(columnActions(shown.state, column(shown, "12"))["move-left"]).toBe(true);
    expect(run(shown, "11", "move-left")).toBe(false);
    expect(rows(shown)).toEqual(START);

    run(shown, "12", "delete");
    expect(columnActions(shown.state, column(shown, "11"))).toMatchObject({
      "move-left": false,
      "move-right": false,
      delete: false,
    });
    expect(run(shown, "11", "delete")).toBe(false);
    expect(rows(shown)).toEqual([["H1"], ["11"], ["21"], ["31"]]);
  });

  it("a table Core can't save has no column actions", () => {
    const shown = editing(tablePage(false));
    expect(columnAt(shown.state, lockedCell(shown))).toBeNull();
  });
});

describe("a column's alignment", () => {
  it("is its header's, or none", () => {
    const shown = editing();
    expect(columnAlignment(shown.state, column(shown, "21"))).toBeNull();
    expect(columnAlignment(shown.state, column(shown, "22"))).toBe("right");
  });

  it("aligns every cell of the column, its header too, as one undo step; the cursor stays", () => {
    const shown = editing();
    putCursor(shown, at(shown, "31", true) + 1);
    expect(alignColumn(shown.state, shown.view.dispatch, column(shown, "21"), "center")).toBe(true);
    expect(kinds(shown).map((row) => row[0])).toEqual([
      "header:center",
      "cell:center",
      "cell:center",
      "cell:center",
    ]);
    expect(columnAlignment(shown.state, column(shown, "21"))).toBe("center");
    expect(rows(shown)).toEqual(START);
    expect(cursor(shown)).toEqual({ cell: "31", row: 3, column: 0, offset: 1 });
    undo(shown.state, shown.view.dispatch);
    expect(kinds(shown).map((row) => row[0])).toEqual(["header:-", "cell:-", "cell:-", "cell:-"]);
  });

  it("is sent as the table's edit", () => {
    const shown = editing();
    const start = shown.state.doc;
    alignColumn(shown.state, shown.view.dispatch, column(shown, "22"), "left");
    const edits = JSON.stringify(pageEditsSince(start, shown.state.doc));
    expect(edits).toContain('"left"');
    expect(edits).not.toContain('"right"');
  });

  it("choosing the alignment it has changes nothing and adds no undo step", () => {
    const shown = editing();
    const before = shown.state.doc;
    const steps = undoDepth(shown.state);
    expect(alignColumn(shown.state, shown.view.dispatch, column(shown, "22"), "right")).toBe(true);
    expect(shown.state.doc).toBe(before);
    expect(undoDepth(shown.state)).toBe(steps);
  });

  it("does nothing in a table Core can't save", () => {
    const shown = editing(tablePage(false));
    const table = shown.state.doc.resolve(lockedCell(shown)).before(1);
    expect(alignColumn(shown.state, shown.view.dispatch, { table, column: 0 }, "center")).toBe(
      false,
    );
  });
});
