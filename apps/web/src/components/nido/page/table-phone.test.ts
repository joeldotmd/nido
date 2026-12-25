import { TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { FROM_CORE } from "./page-typing";
import {
  closePhoneTableMenu,
  closesPhoneTableMenu,
  phoneColumnHandle,
  phoneRowHandle,
  phoneTableAt,
  phoneTableMenuOf,
  PHONE_TAP,
  togglePhoneTableGroup,
  togglePhoneTableMenu,
} from "./table-phone";
import { at, editorOf, lockedCell, putCursor, selectCells, tablePage } from "./table-test-helpers";

let shown: Editor | null = null;
afterEach(() => {
  shown?.destroy();
  shown = null;
});

const open = (document = tablePage()) => {
  shown = editorOf(document);
  return shown;
};

describe("phoneTableAt", () => {
  it("in a cell: its row, its column and the handles", () => {
    const page = open();
    putCursor(page, at(page, "22"));
    const found = phoneTableAt(page.state);
    expect(found).toMatchObject({ row: { row: 2 }, column: { column: 1 }, handles: true });
    expect(found?.row.table).toBe(found?.column.table);
    expect(page.state.doc.nodeAt(found!.cell)?.textContent).toBe("22");
  });

  it("in the header row too", () => {
    const page = open();
    putCursor(page, at(page, "H1"));
    expect(phoneTableAt(page.state)).toMatchObject({
      row: { row: 0 },
      column: { column: 0 },
      handles: true,
    });
  });

  it("with words selected in a cell: the table, but no handles", () => {
    const page = open();
    const end = at(page, "21");
    page.view.dispatch(
      page.state.tr.setSelection(TextSelection.create(page.state.doc, end - 2, end)),
    );
    expect(phoneTableAt(page.state)).toMatchObject({ row: { row: 2 }, handles: false });
  });

  it("with cells selected: the table, at the cell the selection ends in, but no handles", () => {
    const page = open();
    selectCells(page, "11", "22");
    expect(phoneTableAt(page.state)).toMatchObject({
      row: { row: 2 },
      column: { column: 1 },
      handles: false,
    });
  });

  it("nothing outside a table, or in a table Core can't save", () => {
    const page = open();
    putCursor(page, at(page, "above"));
    expect(phoneTableAt(page.state)).toBeNull();
    const locked = open(tablePage(false));
    putCursor(locked, lockedCell(locked));
    expect(phoneTableAt(locked.state)).toBeNull();
  });

  it("nothing for a selection from a cell out of the table", () => {
    const page = open();
    page.view.dispatch(
      page.state.tr.setSelection(
        TextSelection.create(page.state.doc, at(page, "31"), at(page, "below")),
      ),
    );
    expect(phoneTableAt(page.state)).toBeNull();
  });
});

/** A table 24px from the window's left, its box 300 wide, from 200 down to 360. */
const TABLE = { left: 24, top: 200, right: 324, bottom: 360 };

describe("phoneRowHandle", () => {
  const found = phoneRowHandle(TABLE, { top: 240, bottom: 280 }, 0);

  it("draws the handle as on desktop, in the margin beside the row, in its middle", () => {
    expect(found.handle).toEqual({ left: 2, top: 247, width: 18, height: 26 });
  });

  it("takes taps on the whole margin beside the row, 44 tall, and none on the table", () => {
    expect(found.area).toEqual({ left: 0, top: 238, width: 24, height: PHONE_TAP });
    expect(found.area.left + found.area.width).toBeLessThanOrEqual(TABLE.left);
  });

  it("starts at the Page's own left edge", () => {
    expect(phoneRowHandle(TABLE, { top: 240, bottom: 280 }, 10).area).toMatchObject({
      left: 10,
      width: 14,
    });
  });
});

describe("phoneColumnHandle", () => {
  it("draws the handle as on desktop, above the table over the column's middle", () => {
    const found = phoneColumnHandle(TABLE, { left: 100, right: 200 });
    expect(found?.handle).toEqual({ left: 137, top: 178, width: 26, height: 18 });
  });

  it("takes taps on the gap above the table, 44 wide, and none on the table", () => {
    const found = phoneColumnHandle(TABLE, { left: 100, right: 200 });
    expect(found?.area).toEqual({ left: 128, top: 174, width: PHONE_TAP, height: 26 });
    expect(found!.area.top + found!.area.height).toBeLessThanOrEqual(TABLE.top);
  });

  it("moves with its column in a table scrolled sideways, and goes once the column's middle is out of the table's box", () => {
    expect(phoneColumnHandle(TABLE, { left: 0, right: 100 })?.handle.left).toBe(37);
    expect(phoneColumnHandle(TABLE, { left: -80, right: 20 })).toBeNull();
    expect(phoneColumnHandle(TABLE, { left: 290, right: 390 })).toBeNull();
  });
});

describe("the phone's table menu", () => {
  it("a tap opens a menu, a second tap on the same closes it, a tap on another opens that one", () => {
    const page = open();
    const store = phoneTableMenuOf(page);
    expect(store.state).toBeNull();
    togglePhoneTableMenu(page, "row");
    expect(store.state).toEqual({ kind: "row", group: null });
    togglePhoneTableMenu(page, "row");
    expect(store.state).toBeNull();
    togglePhoneTableMenu(page, "table");
    togglePhoneTableMenu(page, "column");
    expect(store.state).toEqual({ kind: "column", group: null });
    closePhoneTableMenu(page);
    expect(store.state).toBeNull();
  });

  it('"Row" and "Column" open in the "Table" menu one at a time, and close on a second tap', () => {
    const page = open();
    const store = phoneTableMenuOf(page);
    togglePhoneTableMenu(page, "table");
    togglePhoneTableGroup(page, "row");
    expect(store.state).toEqual({ kind: "table", group: "row" });
    togglePhoneTableGroup(page, "column");
    expect(store.state).toEqual({ kind: "table", group: "column" });
    togglePhoneTableGroup(page, "column");
    expect(store.state).toEqual({ kind: "table", group: null });
  });

  it("closes as the cursor moves or the Page is typed in, not for Core's own changes after a save", () => {
    const page = open();
    putCursor(page, at(page, "22"));
    const { tr } = page.state;
    expect(closesPhoneTableMenu(tr)).toBe(false);
    expect(closesPhoneTableMenu(page.state.tr.insertText("x"))).toBe(true);
    expect(
      closesPhoneTableMenu(
        page.state.tr.setSelection(TextSelection.create(page.state.doc, at(page, "11"))),
      ),
    ).toBe(true);
    expect(closesPhoneTableMenu(page.state.tr.insertText("x").setMeta(FROM_CORE, true))).toBe(
      false,
    );
  });

  it("tells who listens of each change", () => {
    const page = open();
    const store = phoneTableMenuOf(page);
    let heard = 0;
    const stop = store.subscribe(() => {
      heard += 1;
    });
    togglePhoneTableMenu(page, "row");
    closePhoneTableMenu(page);
    stop();
    togglePhoneTableMenu(page, "row");
    expect(heard).toBe(2);
  });
});
