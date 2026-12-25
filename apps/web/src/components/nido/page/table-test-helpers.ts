import type { BlockData, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { Editor } from "@tiptap/react";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";

/** The table the row and column tests edit, and ways to look at it. Tests only. */

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
const bold = (value: string): PageInline => ({
  type: "strong",
  children: [text(value)],
  range: noRange,
});
const blockOf = (key: string, data: BlockData, range = noRange): PageBlock => ({
  key,
  id: null,
  range,
  byteRange: range,
  contentRange: range,
  data,
  children: [],
});

const tableSource = "| H1 | H2 |\n| - | -: |\n| 11 | 12 |\n| 21 | 22 |\n| 31 | 32 |";

/** A paragraph, a table of a header row and three rows, its second column right-aligned, and a paragraph. */
export function tablePage(editable = true): PageDocument {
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
          align: [null, "right"],
          rows: [
            cells("H1", "H2"),
            [[text("11")], [bold("12")]],
            cells("21", "22"),
            cells("31", "32"),
          ],
          editable,
        },
        { start, end: start + tableSource.length },
      ),
      blockOf("b2", { type: "paragraph", inline: [text("below")] }),
    ],
  };
}

/** An editor showing `document`, with the Page's typing. The caller destroys it. */
export function editorOf(document = tablePage()) {
  return new Editor({
    extensions: [...pageExtensions(), PageTyping],
    content: pageDocumentToTiptap(document, links),
    enableInputRules: false,
    enablePasteRules: false,
  });
}

/** The position just after `needle`, or before it with `before`. */
export function at(shown: Editor, needle: string, before = false): number {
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

/** Each row's cells' text. */
export function rows(shown: Editor): string[][] {
  const found: string[][] = [];
  shown.state.doc.descendants((node) => {
    if (node.type.name !== "tableRow") return true;
    const row: string[] = [];
    node.forEach((cell) => row.push(cell.textContent));
    found.push(row);
    return false;
  });
  return found;
}

/** Each row's cells' node type and alignment, as `cell:right` or `header:-`. */
export function kinds(shown: Editor): string[][] {
  const found: string[][] = [];
  shown.state.doc.descendants((node) => {
    if (node.type.name !== "tableRow") return true;
    const row: string[] = [];
    node.forEach((cell) => {
      const kind = cell.type.name === "tableHeader" ? "header" : "cell";
      const align: unknown = cell.attrs.align;
      row.push(`${kind}:${typeof align === "string" ? align : "-"}`);
    });
    found.push(row);
    return false;
  });
  return found;
}

/** The text of the cell the cursor is in, its row's index and its column's, and the offset in it. */
export function cursor(shown: Editor) {
  const { $from } = shown.state.selection;
  const cellDepth = $from.depth - 1;
  return {
    cell: $from.parent.textContent,
    row: $from.index(cellDepth - 2),
    column: $from.index(cellDepth - 1),
    offset: $from.parentOffset,
  };
}

export const putCursor = (shown: Editor, position: number) =>
  shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, position)));

/** A place inside the first cell of a table Core can't save. */
export function lockedCell(shown: Editor): number {
  let inside = -1;
  shown.state.doc.descendants((node, position) => {
    if (inside < 0 && node.type.name === "tableCell") inside = position + 2;
    return inside < 0;
  });
  return inside;
}

/** The cells from the one holding `from` to the one holding `to`, selected as cells. */
export function selectCells(shown: Editor, from: string, to: string) {
  const { doc } = shown.state;
  const cellOf = (needle: string) => doc.resolve(at(shown, needle)).before(-1);
  shown.view.dispatch(
    shown.state.tr.setSelection(CellSelection.create(doc, cellOf(from), cellOf(to))),
  );
}
