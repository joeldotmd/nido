import type { BlockData, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { undo } from "@tiptap/pm/history";
import { Selection, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { MarkdownTyping } from "./markdown-typing";
import { pageEditsSince } from "./page-edits";
import { runPageKey } from "./page-keys";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { keepCursor } from "./use-page-saving";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
const blockOf = (key: string, data: BlockData, range = noRange): PageBlock => ({
  key,
  id: null,
  range,
  byteRange: range,
  contentRange: range,
  data,
  children: [],
});

const tableSource = "| H1 | H2 |\n| - | - |\n| 11 | 12 |\n| 21 | 22 |";

/** A paragraph, a table of a header row and two rows, and `below`: paragraphs' words, or blocks. */
function tablePage(editable = true, below: (string | BlockData)[] = ["below"]): PageDocument {
  const pageText = `above\n\n${tableSource}\n\nbelow\n`;
  const start = pageText.indexOf(tableSource);
  const cells = (...words: string[]) => words.map((word) => [text(word)]);
  return {
    schema: "nido.page-document.v1",
    pageId: null,
    revision: "r",
    text: pageText,
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks: [
      blockOf("b0", { type: "paragraph", inline: [text("above")] }),
      blockOf(
        "b1",
        {
          type: "table",
          align: [null, null],
          rows: [cells("H1", "H2"), cells("11", "12"), cells("21", "22")],
          editable,
        },
        { start, end: start + tableSource.length },
      ),
      ...below.map((block, index) =>
        blockOf(
          `b${index + 2}`,
          typeof block === "string" ? { type: "paragraph", inline: [text(block)] } : block,
        ),
      ),
    ],
  };
}

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(document = tablePage()) {
  editor = new Editor({
    extensions: [...pageExtensions(), PageTyping, MarkdownTyping],
    content: pageDocumentToTiptap(document, links),
    enableInputRules: false,
    enablePasteRules: false,
  });
  return editor;
}

/** The position just after `needle`, or before it with `before`. */
function at(shown: Editor, needle: string, before = false): number {
  let found: number | null = null;
  shown.state.doc.descendants((node, position) => {
    if (found !== null || !node.isText) return found === null;
    const index = (node.text ?? "").indexOf(needle);
    if (index >= 0) found = position + index + (before ? 0 : needle.length);
    return true;
  });
  if (found === null) throw new Error(`No "${needle}"`);
  return found;
}

/** Each row's cells' text, and how many paragraphs each cell holds where that isn't one. */
function rows(shown: Editor): string[][] {
  const found: string[][] = [];
  shown.state.doc.descendants((node) => {
    if (node.type.name !== "tableRow") return true;
    const row: string[] = [];
    node.forEach((cell) =>
      row.push(cell.childCount === 1 ? cell.textContent : `${cell.childCount} paragraphs`),
    );
    found.push(row);
    return false;
  });
  return found;
}

/** The text of the cell the cursor is in, the cursor's offset in it, and whether text is selected. */
function cursor(shown: Editor) {
  const { $from, empty } = shown.state.selection;
  return { cell: $from.parent.textContent, offset: $from.parentOffset, empty };
}

/**
 * Presses Enter through the view's own key handling. The editor kit's `keyboardShortcut` keeps a
 * key's steps but not where it puts the cursor.
 */
const enterAt = (shown: Editor, from: number, to = from) => {
  shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, from, to)));
  const event = new KeyboardEvent("keydown", { key: "Enter" });
  return shown.view.someProp("handleKeyDown", (handle) => handle(shown.view, event)) === true;
};

describe("Enter in a table's cell", () => {
  it("moves to the cell below, at the end of its text, and changes nothing", () => {
    const shown = editing();
    const before = shown.state.doc;
    enterAt(shown, at(shown, "11", true));
    expect(cursor(shown)).toEqual({ cell: "21", offset: 2, empty: true });
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("in the header row, moves to the first row below it", () => {
    const shown = editing();
    enterAt(shown, at(shown, "H2"));
    expect(cursor(shown)).toEqual({ cell: "12", offset: 2, empty: true });
  });

  it("with text selected in the cell, moves on and keeps the text", () => {
    const shown = editing();
    enterAt(shown, at(shown, "11", true), at(shown, "11"));
    expect(cursor(shown)).toEqual({ cell: "21", offset: 2, empty: true });
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["21", "22"],
    ]);
  });

  it("in the last row, adds a row below with the cursor in the same column", () => {
    const shown = editing();
    enterAt(shown, at(shown, "22"));
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["21", "22"],
      ["", ""],
    ]);
    expect(shown.state.selection.$from.index(shown.state.selection.$from.depth - 2)).toBe(1);
    expect(cursor(shown)).toEqual({ cell: "", offset: 0, empty: true });
  });

  it("a row added by Enter is sent as a new row, and undo takes it away", () => {
    const shown = editing();
    const start = shown.state.doc;
    enterAt(shown, at(shown, "21"));
    shown.commands.insertContent("31");
    const edits = pageEditsSince(start, shown.state.doc);
    expect(JSON.stringify(edits)).toContain('"31"');
    undo(shown.state, shown.view.dispatch);
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("never splits the cell: each cell keeps one paragraph", () => {
    const shown = editing();
    enterAt(shown, at(shown, "11", true));
    enterAt(shown, at(shown, "H1", true));
    for (const row of rows(shown)) for (const cell of row) expect(cell).not.toMatch(/paragraphs/);
  });

  it("in a table Core can't save, changes nothing", () => {
    const shown = editing(tablePage(false));
    const before = shown.state.doc;
    enterAt(shown, at(shown, "22"));
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("outside a table, still makes a new paragraph", () => {
    const shown = editing();
    enterAt(shown, at(shown, "above"));
    let paragraphs = 0;
    shown.state.doc.forEach((node) => (paragraphs += node.type.name === "paragraph" ? 1 : 0));
    expect(paragraphs).toBe(3);
  });
});

describe("typing in a table Core can't save", () => {
  it("changes nothing", () => {
    const shown = editing(tablePage(false));
    const before = shown.state.doc;
    shown.commands.setTextSelection(at(shown, "12"));
    type(shown, "x");
    expect(shown.state.doc.eq(before)).toBe(true);
  });
});

describe("Shift+Enter in a cell", () => {
  const shiftEnter = (shown: Editor) =>
    shown.view.someProp("handleKeyDown", (handle) =>
      handle(shown.view, new KeyboardEvent("keydown", { key: "Enter", shiftKey: true })),
    );

  it("starts a new line in the same cell, sent as a line break, and undo takes it away", () => {
    const shown = editing();
    const start = shown.state.doc;
    shown.commands.setTextSelection(at(shown, "12"));
    shiftEnter(shown);
    type(shown, "x");
    expect(rows(shown)[1]).toEqual(["11", "12x"]);
    let breaks = 0;
    shown.state.doc.descendants((node) => void (breaks += node.type.name === "hardBreak" ? 1 : 0));
    expect(breaks).toBe(1);
    expect(JSON.stringify(pageEditsSince(start, shown.state.doc))).toContain('"break"');
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(start)).toBe(true);
  });
});

describe("typing in a table Core can save", () => {
  it("changes the cell's text", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "12"));
    shown.commands.insertContent("x");
    expect(rows(shown)[1]).toEqual(["11", "12x"]);
  });
});

/** Types `words` letter by letter at the cursor, as the browser's text input does. */
function type(shown: Editor, words: string) {
  const { view } = shown;
  for (const letter of words) {
    const { from, to } = view.state.selection;
    const typed = () => view.state.tr.insertText(letter, from, to);
    const handled = view.someProp("handleTextInput", (handle) =>
      handle(view, from, to, letter, typed),
    );
    if (handled !== true) view.dispatch(typed());
  }
}

/** Pastes as the browser does on Mod+V, with the clipboard's text and, if given, its HTML. */
function paste(shown: Editor, plain: string, html?: string) {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", plain);
  if (html !== undefined) clipboardData.setData("text/html", html);
  shown.view.dom.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
  );
}

describe("block shortcuts in a cell do nothing", () => {
  for (const typed of ["- ", "* ", "1. ", "[ ] ", "> ", "# ", "### ", "```js "]) {
    it(`typing "${typed}" at a cell's start stays text`, () => {
      const shown = editing();
      shown.commands.setTextSelection(at(shown, "11", true));
      type(shown, typed);
      expect(rows(shown)[1]).toEqual([`${typed}11`, "12"]);
    });
  }

  it("typing --- in an empty cell stays text", () => {
    const shown = editing();
    enterAt(shown, at(shown, "22"));
    type(shown, "---");
    expect(rows(shown)[3]).toEqual(["", "---"]);
  });

  it("the list, quote and heading commands leave the cell as it is", () => {
    const shown = editing();
    const before = shown.state.doc;
    shown.commands.setTextSelection(at(shown, "12"));
    shown.commands.toggleBulletList();
    shown.commands.toggleOrderedList();
    runPageKey(shown, "page.toDo");
    shown.commands.toggleBlockquote();
    shown.commands.setHeading({ level: 1 });
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("inline Markdown still works in a cell", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "12"));
    type(shown, " **big**");
    expect(rows(shown)[1]).toEqual(["11", "12 big"]);
    expect(
      shown.state.doc.rangeHasMark(
        at(shown, "big", true),
        at(shown, "big"),
        shown.schema.marks.bold!,
      ),
    ).toBe(true);
  });
});

/** Drops `plain` from outside the Page at `position`, which jsdom can't find from coordinates. */
function drop(shown: Editor, plain: string, position: number) {
  shown.view.posAtCoords = () => ({ pos: position, inside: -1 });
  const dataTransfer = new DataTransfer();
  dataTransfer.setData("text/plain", plain);
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  shown.view.dom.dispatchEvent(event);
}

describe("text dropped from outside the Page", () => {
  it("between two cells of a row, changes nothing", () => {
    const shown = editing();
    const start = shown.state.doc;
    drop(shown, "one", shown.state.doc.resolve(at(shown, "12", true)).before(-1));
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("into a cell arrives as one line", () => {
    const shown = editing();
    const start = shown.state.doc;
    drop(shown, "one\ntwo\r\n\r\nthree", at(shown, "12"));
    expect(rows(shown)[1]).toEqual(["11", "12one two three"]);
    expect(JSON.stringify(pageEditsSince(start, shown.state.doc))).toContain("12one two three");
  });
});

/** Drags `dragged` within the Page and drops it at `position`, as the editor kit's own drag does. */
function drag(shown: Editor, dragged: Selection, position: number) {
  shown.view.dispatch(shown.state.tr.setSelection(dragged));
  shown.view.dragging = { slice: dragged.content(), move: true };
  drop(shown, dragged.content().content.textBetween(0, dragged.content().size, "\n\n"), position);
}

/** The names of the document's top-level blocks. */
const blocks = (shown: Editor) => {
  const names: string[] = [];
  shown.state.doc.forEach((node) => names.push(node.type.name));
  return names;
};

describe("text dragged within the Page into a cell", () => {
  it("from two paragraphs, arrives as one line, the table whole; one undo takes it back", () => {
    const shown = editing(tablePage(true, ["After words.", "Second paragraph."]));
    const start = shown.state.doc;
    const from = at(shown, "After", true);
    drag(
      shown,
      TextSelection.create(shown.state.doc, from, at(shown, "paragraph.")),
      at(shown, "12"),
    );
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12After words. Second paragraph."],
      ["21", "22"],
    ]);
    expect(blocks(shown)).toEqual(["paragraph", "table", "paragraph"]);
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("as a whole cell, moves its text and adds no column", () => {
    const shown = editing();
    const cell = shown.state.doc.resolve(at(shown, "21", true)).before(-1);
    drag(shown, CellSelection.create(shown.state.doc, cell), at(shown, "12"));
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "1221"],
      ["", "22"],
    ]);
  });

  it("from inside one paragraph, keeps its marks", () => {
    const shown = editing();
    const from = at(shown, "below", true);
    shown.commands.setTextSelection({ from, to: from + 5 });
    shown.commands.setBold();
    drag(shown, TextSelection.create(shown.state.doc, from, from + 5), at(shown, "12"));
    expect(rows(shown)[1]).toEqual(["11", "12below"]);
    const dropped = shown.state.doc.nodeAt(at(shown, "below", true));
    expect(dropped?.marks.map((mark) => mark.type.name)).toEqual(["bold"]);
  });

  it("between two rows, changes nothing", () => {
    const shown = editing(tablePage(true, ["After words.", "Second paragraph."]));
    const start = shown.state.doc;
    const from = at(shown, "After", true);
    const between = shown.state.doc.resolve(at(shown, "21", true)).before(-2);
    drag(shown, TextSelection.create(shown.state.doc, from, at(shown, "paragraph.")), between);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("as lines of code, arrives as one line", () => {
    const shown = editing(
      tablePage(true, [{ type: "code", lang: null, text: "let a = 1;\nlet b = 2;" }]),
    );
    const from = at(shown, "let a", true);
    drag(shown, TextSelection.create(shown.state.doc, from, at(shown, "b = 2;")), at(shown, "12"));
    expect(rows(shown)[1]).toEqual(["11", "12let a = 1; let b = 2;"]);
  });

  it("between two cells of a row, changes nothing", () => {
    const shown = editing();
    const start = shown.state.doc;
    const cell = shown.state.doc.resolve(at(shown, "21", true)).before(-1);
    const between = shown.state.doc.resolve(at(shown, "12", true)).before(-1);
    drag(shown, CellSelection.create(shown.state.doc, cell), between);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("onto itself, changes nothing", () => {
    const shown = editing();
    const start = shown.state.doc;
    const from = at(shown, "11", true);
    drag(shown, TextSelection.create(shown.state.doc, from, from + 2), from + 1);
    expect(shown.state.doc.eq(start)).toBe(true);
  });
});

describe("a paste into a cell", () => {
  it("arrives as one line of text", () => {
    const shown = editing();
    const start = shown.state.doc;
    shown.commands.setTextSelection(at(shown, "12"));
    paste(shown, "one\ntwo");
    expect(rows(shown)[1]).toEqual(["11", "12one two"]);
    expect(JSON.stringify(pageEditsSince(start, shown.state.doc))).toContain("12one two");
  });

  it("of a list from a web page keeps every item's words, on one line", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "12"));
    paste(shown, "red\nblue", "<ul><li>red</li><li>blue</li></ul>");
    expect(rows(shown)[1]).toEqual(["11", "12red blue"]);
  });

  it("over selected text replaces it", () => {
    const shown = editing();
    shown.commands.setTextSelection({ from: at(shown, "21", true), to: at(shown, "21") });
    paste(shown, "x\r\n\r\ny");
    expect(rows(shown)[2]).toEqual(["x y", "22"]);
  });

  /** A spreadsheet's copy of `cells`: its HTML table, and its text a tab between cells. */
  const sheet = (cells: string[][]): [string, string] => [
    cells.map((row) => row.join("\t")).join("\n"),
    `<table>${cells.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</table>`,
  ];

  it("of cells from a spreadsheet fills the cells from the cursor's, replacing what they held", () => {
    const shown = editing();
    const start = shown.state.doc;
    shown.commands.setTextSelection(at(shown, "11", true));
    paste(
      shown,
      ...sheet([
        ["a", "b"],
        ["c", "d"],
      ]),
    );
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(cursor(shown)).toEqual({ cell: "d", offset: 1, empty: true });
    expect(JSON.stringify(pageEditsSince(start, shown.state.doc))).toContain('"d"');
  });

  it("of cells running past the table's edge grows it: new columns with an empty header, new rows", () => {
    const shown = editing();
    const start = shown.state.doc;
    shown.commands.setTextSelection(at(shown, "12"));
    paste(
      shown,
      ...sheet([
        ["x", "y"],
        ["z", "w"],
        ["u", "v"],
      ]),
    );
    expect(rows(shown)).toEqual([
      ["H1", "H2", ""],
      ["11", "x", "y"],
      ["21", "z", "w"],
      ["", "u", "v"],
    ]);
    const table = shown.state.doc.child(1);
    expect(table.child(0).child(2).type.name).toBe("tableHeader");
    expect(table.child(3).child(0).type.name).toBe("tableCell");
    expect(cursor(shown)).toEqual({ cell: "v", offset: 1, empty: true });
    const edits = JSON.stringify(pageEditsSince(start, shown.state.doc));
    for (const word of ['"y"', '"u"', '"v"']) expect(edits).toContain(word);
    // One undo takes it all back.
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("of cells is one undo step of its own, apart from typing just before it", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "22"));
    type(shown, "!");
    paste(
      shown,
      ...sheet([
        ["a", "b"],
        ["c", "d"],
      ]),
    );
    undo(shown.state, shown.view.dispatch);
    expect(rows(shown)).toEqual([
      ["H1", "H2"],
      ["11", "12"],
      ["21", "22!"],
    ]);
  });

  it("of a Markdown table's text fills the cells too", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "H2"));
    paste(shown, "| a | b |\n| - | - |\n| c | d |");
    expect(rows(shown)).toEqual([
      ["H1", "a", "b"],
      ["11", "c", "d"],
      ["21", "22", ""],
    ]);
  });

  it("of cells from a web page keeps a cell's list items as lines, saved with line breaks", () => {
    const shown = editing();
    const start = shown.state.doc;
    shown.commands.setTextSelection(at(shown, "11"));
    paste(
      shown,
      "a\tmilk eggs",
      "<table><tr><td>a</td><td><ul><li>milk</li><li>eggs</li></ul></td></tr></table>",
    );
    const cell = shown.state.doc.child(1).child(1).child(1).firstChild;
    const parts: string[] = [];
    cell?.forEach((inline) => parts.push(inline.isText ? (inline.text ?? "") : inline.type.name));
    expect(parts).toEqual(["\u2022 milk", "hardBreak", "\u2022 eggs"]);
    expect(JSON.stringify(pageEditsSince(start, shown.state.doc))).toContain('"break"');
  });

  it("of one cell from a spreadsheet arrives as its text", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "12"));
    paste(shown, ...sheet([["q"]]));
    expect(rows(shown)[1]).toEqual(["11", "12q"]);
  });

  it("outside a table still arrives as blocks", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "below"));
    paste(shown, "one\n\ntwo");
    let paragraphs = 0;
    shown.state.doc.forEach((node) => (paragraphs += node.type.name === "paragraph" ? 1 : 0));
    expect(paragraphs).toBe(3);
  });
});

/**
 * Replaces the table as a save's answer does when Core reads a cell differently from how it was
 * typed, and puts the cursor back the same way.
 */
function answerWith(shown: Editor, table = shown.state.doc.child(1)) {
  const start = shown.state.doc.child(0).nodeSize;
  const transaction = shown.state.tr.replaceWith(
    start,
    start + shown.state.doc.child(1).nodeSize,
    table,
  );
  keepCursor(shown.state, transaction);
  shown.view.dispatch(transaction);
}

describe("a save's answer that replaces the table", () => {
  it("keeps the cursor in its cell, at its offset", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "11", true) + 1);
    answerWith(shown);
    expect(cursor(shown)).toEqual({ cell: "11", offset: 1, empty: true });
  });

  it("keeps it in a header cell", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "H2"));
    answerWith(shown);
    expect(cursor(shown)).toEqual({ cell: "H2", offset: 2, empty: true });
  });

  it("leaves it where it maps to when the table has fewer rows, not in another row", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "11", true) + 1);
    const table = shown.state.doc.child(1);
    answerWith(
      shown,
      table.copy(
        table.content
          .cut(0, table.child(0).nodeSize)
          .append(table.content.cut(table.child(0).nodeSize + table.child(1).nodeSize)),
      ),
    );
    expect(shown.state.selection.$from.parent.textContent).toBe("below");
  });

  it("leaves it where it maps to when the cursor's row is gone", () => {
    const shown = editing();
    shown.commands.setTextSelection(at(shown, "22"));
    const table = shown.state.doc.child(1);
    answerWith(
      shown,
      table.copy(table.content.cut(0, table.child(0).nodeSize + table.child(1).nodeSize)),
    );
    expect(shown.state.selection.$from.parent.textContent).toBe("below");
  });
});
