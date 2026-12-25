import { CellSelection } from "@tiptap/pm/tables";
import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { TableCellView } from "./table-cell-view";

const paragraph = (words: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text: words }],
});
const row = (type: string, words: string[]): JSONContent => ({
  type: "tableRow",
  content: words.map((each) => ({ type, content: [paragraph(each)] })),
});
const table = (editable = true): JSONContent => ({
  type: "table",
  attrs: { editable },
  content: [row("tableHeader", ["H1", "H2"]), row("tableCell", ["11", "12"])],
});

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.replaceChildren();
});

function editing(blocks: JSONContent[]) {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [...pageExtensions(), PageTyping, TableCellView],
    content: { type: "doc", content: blocks },
    enableInputRules: false,
    enablePasteRules: false,
  });
  return editor;
}

/** The position just after `needle`. */
function at(shown: Editor, needle: string): number {
  let found: number | null = null;
  shown.state.doc.descendants((node, position) => {
    if (found !== null || !node.isText) return found === null;
    const index = (node.text ?? "").indexOf(needle);
    if (index >= 0) found = position + index + needle.length;
    return true;
  });
  if (found === null) throw new Error(`No "${needle}"`);
  return found;
}

const put = (shown: Editor, position: number) =>
  shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, position)));
const ringed = (shown: Editor) =>
  [...shown.view.dom.querySelectorAll(".nido-cursor-cell")].map((cell) => cell.textContent);
const tableOf = (shown: Editor) => {
  const found = shown.view.dom.querySelector("table");
  if (!(found instanceof HTMLTableElement)) throw new Error("No table");
  return found;
};

/** Gives `element` a layout jsdom doesn't: its box, and for a table its scroll sizes. */
function lay(element: Element, left: number, width: number) {
  element.getBoundingClientRect = () => new DOMRect(left, 0, width, 20);
}
function scrolls(element: HTMLElement, clientWidth: number, scrollWidth: number) {
  Object.defineProperty(element, "clientWidth", { configurable: true, value: clientWidth });
  Object.defineProperty(element, "scrollWidth", { configurable: true, value: scrollWidth });
  Object.defineProperty(element, "scrollLeft", { configurable: true, writable: true, value: 0 });
}

describe("the cell with the cursor", () => {
  it("is marked, and only it, while the cursor is in it", () => {
    const shown = editing([paragraph("above"), table()]);
    put(shown, at(shown, "12"));
    expect(ringed(shown)).toEqual(["12"]);
    put(shown, at(shown, "H1"));
    expect(ringed(shown)).toEqual(["H1"]);
    put(shown, at(shown, "above"));
    expect(ringed(shown)).toEqual([]);
  });

  it("isn't marked in cells selected by a drag, which are tinted instead", () => {
    const shown = editing([table()]);
    const cells: number[] = [];
    shown.state.doc.descendants((node, position) => {
      if (node.type.name === "tableCell") cells.push(position);
      return true;
    });
    const [first, last] = [cells[0], cells.at(-1)];
    if (first === undefined || last === undefined) throw new Error("No cells");
    shown.view.dispatch(
      shown.state.tr.setSelection(CellSelection.create(shown.state.doc, first, last)),
    );
    expect(ringed(shown)).toEqual([]);
    expect(shown.view.dom.querySelectorAll(".selectedCell")).toHaveLength(2);
  });

  it("isn't marked in a table that can't be typed in", () => {
    const shown = editing([table(false)]);
    put(shown, at(shown, "12"));
    expect(ringed(shown)).toEqual([]);
  });
});

describe("a table wider than the Page", () => {
  const edges = (element: HTMLElement) => [
    element.hasAttribute("data-nido-more-left"),
    element.hasAttribute("data-nido-more-right"),
  ];

  it("marks the side, or sides, with more columns as it scrolls", () => {
    const shown = editing([table()]);
    const shownTable = tableOf(shown);
    scrolls(shownTable, 300, 900);
    shownTable.dispatchEvent(new Event("scroll"));
    expect(edges(tableOf(shown))).toEqual([false, true]);
    tableOf(shown).scrollLeft = 200;
    tableOf(shown).dispatchEvent(new Event("scroll"));
    expect(edges(tableOf(shown))).toEqual([true, true]);
    tableOf(shown).scrollLeft = 600;
    tableOf(shown).dispatchEvent(new Event("scroll"));
    expect(edges(tableOf(shown))).toEqual([true, false]);
  });

  it("marks only the table that scrolled", () => {
    const shown = editing([paragraph("above"), table(), paragraph("between"), table()]);
    const [first, second] = [...shown.view.dom.querySelectorAll("table")];
    if (!(first instanceof HTMLElement) || !(second instanceof HTMLElement)) {
      throw new Error("No tables");
    }
    scrolls(first, 300, 900);
    scrolls(second, 300, 900);
    second.scrollLeft = 600;
    second.dispatchEvent(new Event("scroll"));
    const shownTables = [...shown.view.dom.querySelectorAll("table")];
    expect(shownTables.map((each) => edges(each))).toEqual([
      [false, false],
      [true, false],
    ]);
  });

  it("marks no side when it fits", () => {
    const shown = editing([table()]);
    scrolls(tableOf(shown), 300, 300);
    tableOf(shown).dispatchEvent(new Event("scroll"));
    expect(edges(tableOf(shown))).toEqual([false, false]);
  });

  it("scrolls the cursor's cell clear of the fade, past either edge", () => {
    const shown = editing([table()]);
    const shownTable = tableOf(shown);
    scrolls(shownTable, 300, 900);
    lay(shownTable, 0, 300);
    const cellOf = (needle: string) => {
      const found = [...shownTable.querySelectorAll("td, th")].find(
        (cell) => cell.textContent === needle,
      );
      if (!(found instanceof HTMLElement)) throw new Error(`No cell "${needle}"`);
      return found;
    };
    shown.view.focus();
    // "12" stands from 280 to 380, past the right edge: its right side goes 48px inside it.
    lay(cellOf("12"), 280, 100);
    put(shown, at(shown, "12"));
    expect(shownTable.scrollLeft).toBe(128);
    // "11" stands from -90 to 10, past the left edge: its left side goes 48px inside it.
    shownTable.scrollLeft = 300;
    lay(cellOf("11"), -90, 100);
    put(shown, at(shown, "11"));
    expect(shownTable.scrollLeft).toBe(162);
  });
});
