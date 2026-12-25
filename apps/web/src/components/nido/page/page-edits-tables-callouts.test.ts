import type {
  BlockData,
  EditBlock,
  EditTableAlign,
  EditTableCell,
  PageBlock,
  PageDocument,
  PageEdit,
  PageInline,
  TableAlign,
} from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { moveTableColumn, moveTableRow } from "@tiptap/pm/tables";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageEditsSince } from "./page-edits";
import { pageExtensions } from "./page-schema";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/demo/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

// ---- Pages built by hand, as Core would send them ----

const noRange = { start: 0, end: 0 };

/** Where `source` is in `pageText`. */
function rangeOf(pageText: string, source: string) {
  const start = pageText.indexOf(source);
  if (start < 0) throw new Error(`No "${source}" in the Page`);
  return { start, end: start + source.length };
}

function blockOf(key: string, data: BlockData, children: PageBlock[] = [], range = noRange) {
  return { key, id: null, range, byteRange: range, contentRange: range, data, children };
}

const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
const p = (key: string, words: string) =>
  blockOf(key, { type: "paragraph", inline: words === "" ? [] : [text(words)] });

function pageOf(blocks: PageBlock[], pageText: string): PageDocument {
  return {
    schema: "nido.page-document.v1",
    pageId: null,
    revision: "r",
    text: pageText,
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks,
  };
}

// ---- An editor to make changes with, its own table commands included ----

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(document: PageDocument) {
  editor = new Editor({
    extensions: pageExtensions(),
    content: pageDocumentToTiptap(document, links),
  });
  return { shown: editor, start: editor.state.doc };
}

/** The position just after `needle` in the editor's text. */
function positionAfter(shown: Editor, needle: string): number {
  let found: number | null = null;
  shown.state.doc.descendants((node, position) => {
    if (found !== null || !node.isText) return found === null;
    const at = (node.text ?? "").indexOf(needle);
    if (at >= 0) found = position + at + needle.length;
    return true;
  });
  if (found === null) throw new Error(`No "${needle}" in the editor`);
  return found;
}

const typeAfter = (shown: Editor, needle: string, words: string) =>
  shown.chain().insertContentAt(positionAfter(shown, needle), words).run();

/** Puts the cursor just after `needle`. */
const cursorAfter = (shown: Editor, needle: string) =>
  shown.commands.setTextSelection(positionAfter(shown, needle));

/** The position of the first node of `type`, and the node. */
function nodeOf(shown: Editor, type: string): { position: number; node: ProseMirrorNode } {
  let found: { position: number; node: ProseMirrorNode } | null = null;
  shown.state.doc.descendants((node, position) => {
    if (found === null && node.type.name === type) found = { position, node };
    return found === null;
  });
  if (found === null) throw new Error(`No ${type} in the editor`);
  return found;
}

// ---- Tables ----

const tableSource = "| H1 | H2 | H3 |\n| :- | - | -: |\n| 11 | 12 | 13 |\n| 21 | 22 | 23 |";

/** A paragraph, a table of three columns, left, unset and right, and a paragraph. */
function tablePage(editable = true): PageDocument {
  const pageText = `above\n\n${tableSource}\n\nbelow\n`;
  const cells = (...words: string[]) => words.map((word) => [text(word)]);
  const table: BlockData = {
    type: "table",
    align: ["left", null, "right"],
    rows: [cells("H1", "H2", "H3"), cells("11", "12", "13"), cells("21", "22", "23")],
    editable,
  };
  return pageOf(
    [p("b0", "above"), blockOf("b1", table, [], rangeOf(pageText, tableSource)), p("b2", "below")],
    pageText,
  );
}

const keep = (row: number, column: number): EditTableCell => ({ kind: "keep", row, column });
const typed = (words: string): EditTableCell => ({
  kind: "new",
  inline: words === "" ? [] : [{ type: "text", value: words }],
});
/** Start row `row`, every cell kept. */
const keptRow = (row: number, columns = [0, 1, 2]) => columns.map((column) => keep(row, column));
const keptAlign = (...columns: number[]): EditTableAlign[] =>
  columns.map((column) => ({ kind: "keep", column }));
const newAlign = (align: TableAlign): EditTableAlign => ({ kind: "new", align });

/** The edit that puts a table continuing the start table `b1` in its place. */
function tableEdit(rows: EditTableCell[][], align = keptAlign(0, 1, 2)): PageEdit {
  return {
    parent: null,
    from: 1,
    to: 2,
    blocks: [{ kind: "new", data: { type: "table", align, rows }, continues: "b1", children: [] }],
  };
}

/** Sets every cell of `column` to `align`, as a column's alignment is held. */
function alignColumn(shown: Editor, column: number, align: TableAlign) {
  const { position, node } = nodeOf(shown, "table");
  const { tr } = shown.state;
  let rowStart = position + 1;
  node.forEach((row) => {
    let cellStart = rowStart + 1;
    row.forEach((cell, _offset, index) => {
      if (index === column) tr.setNodeAttribute(cellStart, "align", align);
      cellStart += cell.nodeSize;
    });
    rowStart += row.nodeSize;
  });
  shown.view.dispatch(tr);
}

describe("pageEditsSince: tables", () => {
  it("an untouched table sends nothing, also when a paragraph beside it changes", () => {
    const { shown, start } = editing(tablePage());
    expect(pageEditsSince(start, shown.state.doc)).toEqual([]);
    typeAfter(shown, "below", "!");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 2,
        to: 3,
        blocks: [
          {
            kind: "new",
            data: { type: "paragraph", inline: [{ type: "text", value: "below!" }] },
            continues: "b2",
            children: [],
          },
        ],
      },
    ]);
  });

  it("typing in a cell keeps every other cell and the alignment", () => {
    const { shown, start } = editing(tablePage());
    typeAfter(shown, "22", "0");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit([keptRow(0), keptRow(1), [keep(2, 0), typed("220"), keep(2, 2)]]),
    ]);
  });

  it("a cell typed in twice and a header cell go as new text, the rest kept", () => {
    const { shown, start } = editing(tablePage());
    typeAfter(shown, "H1", "!");
    typeAfter(shown, "13", "?");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit([
        [typed("H1!"), keep(0, 1), keep(0, 2)],
        [keep(1, 0), keep(1, 1), typed("13?")],
        keptRow(2),
      ]),
    ]);
  });

  it("a row added between two rows is new cells, every start row kept", () => {
    const { shown, start } = editing(tablePage());
    cursorAfter(shown, "12");
    shown.commands.addRowAfter();
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit([keptRow(0), keptRow(1), [typed(""), typed(""), typed("")], keptRow(2)]),
    ]);
  });

  it("a row deleted leaves the others kept", () => {
    const { shown, start } = editing(tablePage());
    cursorAfter(shown, "12");
    shown.commands.deleteRow();
    expect(pageEditsSince(start, shown.state.doc)).toEqual([tableEdit([keptRow(0), keptRow(2)])]);
  });

  it("a row moved keeps its cells where it went", () => {
    const { shown, start } = editing(tablePage());
    cursorAfter(shown, "12");
    moveTableRow({ from: 2, to: 1 })(shown.state, shown.view.dispatch);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit([keptRow(0), keptRow(2), keptRow(1)]),
    ]);
  });

  it("a column added is a new cell in each row and a new alignment", () => {
    const { shown, start } = editing(tablePage());
    cursorAfter(shown, "H2");
    shown.commands.addColumnAfter();
    expect(shown.state.doc.child(1).firstChild?.child(2).attrs.align).toBeNull();
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit(
        [0, 1, 2].map((row) => [keep(row, 0), keep(row, 1), typed(""), keep(row, 2)]),
        [...keptAlign(0, 1), newAlign(null), ...keptAlign(2)],
      ),
    ]);
  });

  it("a column deleted takes its alignment with it", () => {
    const { shown, start } = editing(tablePage());
    cursorAfter(shown, "H2");
    shown.commands.deleteColumn();
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit(
        [0, 1, 2].map((row) => keptRow(row, [0, 2])),
        keptAlign(0, 2),
      ),
    ]);
  });

  it("a column moved keeps its cells and its alignment where it went", () => {
    const { shown, start } = editing(tablePage());
    cursorAfter(shown, "12");
    moveTableColumn({ from: 0, to: 2 })(shown.state, shown.view.dispatch);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit(
        [0, 1, 2].map((row) => keptRow(row, [1, 2, 0])),
        keptAlign(1, 2, 0),
      ),
    ]);
  });

  it("a column's alignment changed is new, every cell kept", () => {
    const { shown, start } = editing(tablePage());
    alignColumn(shown, 1, "center");
    // Changing a cell's alignment makes it a new node, though its text is the same.
    const rows = pageEditsSince(start, shown.state.doc)[0]?.blocks[0];
    expect(rows?.kind === "new" && rows.data.type === "table" && rows.data.align).toEqual([
      ...keptAlign(0),
      newAlign("center"),
      ...keptAlign(2),
    ]);
  });

  it("a column whose every cell was typed over keeps its place's alignment", () => {
    const { shown, start } = editing(tablePage());
    for (const word of ["H3", "13", "23"]) typeAfter(shown, word, "+");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit([
        [keep(0, 0), keep(0, 1), typed("H3+")],
        [keep(1, 0), keep(1, 1), typed("13+")],
        [keep(2, 0), keep(2, 1), typed("23+")],
      ]),
    ]);
  });

  it("a row copied below itself: the first keeps the start row, the copy is new text", () => {
    const { shown, start } = editing(tablePage());
    const { position, node } = nodeOf(shown, "table");
    const row = node.child(1);
    const afterRow = position + 1 + node.child(0).nodeSize + row.nodeSize;
    shown.view.dispatch(shown.state.tr.insert(afterRow, row));
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit([keptRow(0), keptRow(1), [typed("11"), typed("12"), typed("13")], keptRow(2)]),
    ]);
  });

  it("a column copied: one start column goes to one column only, the copy is new text", () => {
    const { shown, start } = editing(tablePage());
    // Copy the first column to the end, then type in the first column: the copy now matches the
    // first start column in more rows than the first column does.
    const { position, node } = nodeOf(shown, "table");
    const { tr } = shown.state;
    let rowStart = position + 1;
    node.forEach((row) => {
      tr.insert(tr.mapping.map(rowStart + row.nodeSize - 1), row.child(0));
      rowStart += row.nodeSize;
    });
    shown.view.dispatch(tr);
    typeAfter(shown, "11", "!");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      tableEdit(
        [
          [keep(0, 0), keep(0, 1), keep(0, 2), typed("H1")],
          [typed("11!"), keep(1, 1), keep(1, 2), typed("11")],
          [keep(2, 0), keep(2, 1), keep(2, 2), typed("21")],
        ],
        [...keptAlign(0, 1, 2), newAlign("left")],
      ),
    ]);
  });

  it("a new table continues nothing: every cell and alignment is new", () => {
    const { shown, start } = editing(pageOf([p("b0", "above")], "above\n"));
    cursorAfter(shown, "above");
    shown.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    const edits = pageEditsSince(start, shown.state.doc);
    const added = edits
      .flatMap((edit) => edit.blocks)
      .find((block) => block.kind === "new" && block.data.type === "table");
    expect(added).toEqual({
      kind: "new",
      data: {
        type: "table",
        align: [newAlign(null), newAlign(null)],
        rows: [
          [typed(""), typed("")],
          [typed(""), typed("")],
        ],
      },
      continues: null,
      children: [],
    });
  });

  it("a table deleted leaves the run, as any block does", () => {
    const { shown, start } = editing(tablePage());
    const { position } = nodeOf(shown, "table");
    shown.view.dispatch(
      shown.state.tr
        .setSelection(NodeSelection.create(shown.state.doc, position))
        .deleteSelection(),
    );
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      { parent: null, from: 1, to: 2, blocks: [] },
    ]);
  });

  it("a table Core can't save is never sent as cells: a copy of it goes as its exact text", () => {
    const { shown, start } = editing(tablePage(false));
    const { node } = nodeOf(shown, "table");
    shown.view.dispatch(
      shown.state.tr.insert(shown.state.doc.content.size, node.copy(node.content)),
    );
    const sent = pageEditsSince(start, shown.state.doc).flatMap((edit) => edit.blocks);
    expect(sent).toEqual([{ kind: "exact", text: tableSource, front: "" }]);
  });

  it("a 1,000-row table with one letter typed: one new cell, the rest kept", () => {
    const rows = 1000;
    const columns = 5;
    const header = Array.from({ length: columns }, (_value, column) => `h${column}`);
    const body = Array.from({ length: rows }, (_value, row) =>
      Array.from({ length: columns }, (_cell, column) => `r${row}c${column}`),
    );
    const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
    const source = [line(header), line(header.map(() => "-")), ...body.map(line)].join("\n");
    const table: BlockData = {
      type: "table",
      align: header.map(() => null),
      rows: [header, ...body].map((row) => row.map((cell) => [text(cell)])),
      editable: true,
    };
    const { shown, start } = editing(
      pageOf([blockOf("b0", table, [], rangeOf(source, source))], `${source}\n`),
    );
    typeAfter(shown, "r500c2", "x");

    const before = performance.now();
    const edits = pageEditsSince(start, shown.state.doc);
    const took = performance.now() - before;
    const sent = edits[0]?.blocks[0];
    if (sent?.kind !== "new" || sent.data.type !== "table") throw new Error("A table expected");
    const cells = sent.data.rows.flat();
    expect(cells.filter((cell) => cell.kind === "new")).toEqual([typed("r500c2x")]);
    expect(cells).toHaveLength((rows + 1) * columns);
    // The time and size this takes, for the pull request to write down.
    console.info(
      `1,000-row table, one letter typed: ${took.toFixed(1)} ms, ${JSON.stringify(edits).length} bytes`,
    );
  });
});

// ---- Callouts and named blocks ----

const calloutSource = "> [!NOTE] Title\n> first\n>\n> second";

/** A callout with a title and two paragraphs, then a paragraph. */
function calloutPage(title = "Title"): PageDocument {
  const pageText = `${calloutSource}\n\nafter\n`;
  const callout: BlockData = {
    type: "callout",
    kind: "note",
    title: title === "" ? [] : [text(title)],
  };
  return pageOf(
    [
      blockOf(
        "b0",
        callout,
        [p("b0.0", "first"), p("b0.1", "second")],
        rangeOf(pageText, calloutSource),
      ),
      p("b1", "after"),
    ],
    pageText,
  );
}

const newParagraph = (words: string, continues: string | null): EditBlock => ({
  kind: "new",
  data: { type: "paragraph", inline: [{ type: "text", value: words }] },
  continues,
  children: [],
});

/** The edit that puts a callout continuing `b0` in its place, its body kept. */
const calloutEdit = (kind: string, title: string): PageEdit => ({
  parent: null,
  from: 0,
  to: 1,
  blocks: [
    {
      kind: "new",
      data: {
        type: "callout",
        kind,
        title: title === "" ? [] : [{ type: "text", value: title }],
      },
      continues: "b0",
      children: [
        { kind: "keep", key: "b0.0" },
        { kind: "keep", key: "b0.1" },
      ],
    },
  ],
});

describe("pageEditsSince: callouts", () => {
  it("typing in a callout's body edits inside it, the title and the other blocks untouched", () => {
    const { shown, start } = editing(calloutPage());
    typeAfter(shown, "first", "!");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      { parent: "b0", from: 0, to: 1, blocks: [newParagraph("first!", "b0.0")] },
    ]);
  });

  it("a paragraph added to the body goes inside the callout", () => {
    const { shown, start } = editing(calloutPage());
    cursorAfter(shown, "second");
    shown.chain().splitBlock().insertContent("third").run();
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      { parent: "b0", from: 2, to: 2, blocks: [newParagraph("third", null)] },
    ]);
  });

  it("a changed kind is the callout's own part: its blocks are kept", () => {
    const { shown, start } = editing(calloutPage());
    const { position } = nodeOf(shown, "callout");
    shown.view.dispatch(shown.state.tr.setNodeAttribute(position, "kind", "warning"));
    expect(pageEditsSince(start, shown.state.doc)).toEqual([calloutEdit("warning", "Title")]);
  });

  it("a changed title is the callout's own part too", () => {
    const { shown, start } = editing(calloutPage());
    typeAfter(shown, "Title", " here");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([calloutEdit("note", "Title here")]);
  });

  it("a title removed sends an empty title", () => {
    const { shown, start } = editing(calloutPage());
    const { position, node } = nodeOf(shown, "calloutTitle");
    shown.view.dispatch(shown.state.tr.delete(position, position + node.nodeSize));
    expect(pageEditsSince(start, shown.state.doc)).toEqual([calloutEdit("note", "")]);
  });

  it("a title typed in the empty title line of a callout without one", () => {
    const { shown, start } = editing(calloutPage(""));
    const { position, node } = nodeOf(shown, "calloutTitle");
    expect(node.content.size).toBe(0);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([]);
    shown.view.dispatch(shown.state.tr.insertText("New", position + 1));
    expect(pageEditsSince(start, shown.state.doc)).toEqual([calloutEdit("note", "New")]);
  });

  it("a new callout continues nothing, its title and body new", () => {
    const { shown, start } = editing(pageOf([p("b0", "above")], "above\n"));
    const { schema } = shown;
    const callout = schema.nodes.callout!.create({ kind: "tip" }, [
      schema.nodes.calloutTitle!.create(null, schema.text("Hint")),
      schema.nodes.paragraph!.create(null, schema.text("body")),
    ]);
    shown.view.dispatch(shown.state.tr.insert(shown.state.doc.content.size, callout));
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 1,
        blocks: [
          {
            kind: "new",
            data: { type: "callout", kind: "tip", title: [{ type: "text", value: "Hint" }] },
            continues: null,
            children: [newParagraph("body", null)],
          },
        ],
      },
    ]);
  });
});

describe("pageEditsSince: an empty callout", () => {
  it("a callout read with no title and no blocks holds an empty title line and an empty paragraph to type in, which send nothing until typed in", () => {
    const source = ":::{tip}\n:::";
    const pageText = `${source}\n\nafter\n`;
    const callout: BlockData = { type: "callout", kind: "tip", title: [] };
    const { shown, start } = editing(
      pageOf([blockOf("b0", callout, [], rangeOf(pageText, source)), p("b1", "after")], pageText),
    );
    const { node, position } = nodeOf(shown, "callout");
    expect(node.content.content.map((child) => child.type.name)).toEqual([
      "calloutTitle",
      "paragraph",
    ]);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([]);
    // In the empty paragraph, past the empty title line.
    shown.view.dispatch(shown.state.tr.insertText("New", position + 4));
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      { parent: "b0", from: 0, to: 0, blocks: [newParagraph("New", null)] },
    ]);
  });

  it("words typed in a callout with no blocks go inside it, its first line and fence kept", () => {
    const source = ":::{tip}\n\n:::";
    const pageText = `${source}\n\nafter\n`;
    const callout: BlockData = { type: "callout", kind: "tip", title: [] };
    const { shown, start } = editing(
      pageOf([blockOf("b0", callout, [], rangeOf(pageText, source)), p("b1", "after")], pageText),
    );
    // After the empty title line.
    const { position } = nodeOf(shown, "callout");
    const { schema } = shown;
    shown.view.dispatch(
      shown.state.tr.insert(position + 3, schema.nodes.paragraph!.create(null, schema.text("New"))),
    );
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      { parent: "b0", from: 0, to: 0, blocks: [newParagraph("New", null)] },
    ]);
  });
});

const fenceSource = ":::{details} More\nhidden\n:::";

/** A named block holding a paragraph, then two paragraphs. */
function fencePage(): PageDocument {
  const pageText = `${fenceSource}\n\none\n\ntwo\n`;
  const fence: BlockData = { type: "colon-fence", name: "details", argument: "More" };
  return pageOf(
    [
      blockOf("b0", fence, [p("b0.0", "hidden")], rangeOf(pageText, fenceSource)),
      p("b1", "one"),
      p("b2", "two"),
    ],
    pageText,
  );
}

/** Moves the named block to the Page's end. */
function moveFenceToEnd(shown: Editor) {
  const { position, node } = nodeOf(shown, "colonFence");
  const { tr } = shown.state;
  tr.delete(position, position + node.nodeSize);
  tr.insert(tr.doc.content.size, node);
  shown.view.dispatch(tr);
}

describe("pageEditsSince: named blocks", () => {
  it("typing in a named block's body edits inside it; its first line is never sent", () => {
    const { shown, start } = editing(fencePage());
    typeAfter(shown, "hidden", "!");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      { parent: "b0", from: 0, to: 1, blocks: [newParagraph("hidden!", "b0.0")] },
    ]);
  });

  it("a named block moved unchanged is kept", () => {
    const { shown, start } = editing(fencePage());
    moveFenceToEnd(shown);
    const sent = pageEditsSince(start, shown.state.doc).flatMap((edit) => edit.blocks);
    expect(sent).toContainEqual({ kind: "keep", key: "b0" });
  });

  it("a named block moved after its body changed goes as a named block that continues it, with the change", () => {
    const { shown, start } = editing(fencePage());
    typeAfter(shown, "hidden", "!");
    moveFenceToEnd(shown);
    const sent = pageEditsSince(start, shown.state.doc).flatMap((edit) => edit.blocks);
    expect(sent).toContainEqual({
      kind: "new",
      data: { type: "colon-fence", name: "details", argument: "More" },
      continues: "b0",
      children: [newParagraph("hidden!", "b0.0")],
    });
  });

  it("a named block pasted from another Page goes as a new one written as it was read, though its key names a block here", () => {
    const { shown, start } = editing(fencePage());
    const other = ":::{aside}\n:class: wide\n\nelsewhere\n:::";
    const { schema } = shown.state;
    const pasted = schema.nodes.colonFence!.create(
      { key: "b2", exact: other, front: "", name: "aside", argument: null },
      schema.nodes.paragraph!.create(null, schema.text("elsewhere")),
    );
    shown.view.dispatch(shown.state.tr.insert(shown.state.doc.content.size, pasted));
    const sent = pageEditsSince(start, shown.state.doc).flatMap((edit) => edit.blocks);
    expect(sent).toContainEqual({
      kind: "new",
      data: {
        type: "colon-fence",
        name: "aside",
        argument: null,
        readFrom: { text: other, front: "" },
      },
      continues: null,
      children: [newParagraph("elsewhere", null)],
    });
  });
});

describe("pageEditsSince: an empty named block", () => {
  const source = ":::{details} More\n:open:\n:::";
  const pageText = `${source}\n\nafter\n`;
  const emptyPage = () =>
    pageOf(
      [
        blockOf(
          "b0",
          { type: "colon-fence", name: "details", argument: "More" },
          [],
          rangeOf(pageText, source),
        ),
        p("b1", "after"),
      ],
      pageText,
    );

  it("holds an empty paragraph to type in, which sends nothing until typed in; words typed go inside it", () => {
    const { shown, start } = editing(emptyPage());
    const { node, position } = nodeOf(shown, "colonFence");
    expect(node.childCount).toBe(1);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([]);
    shown.view.dispatch(shown.state.tr.insertText("New", position + 2));
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      { parent: "b0", from: 0, to: 0, blocks: [newParagraph("New", null)] },
    ]);
  });

  it("a body emptied again sends the edit that removes what was typed, inside it", () => {
    const { shown, start } = editing(fencePage());
    const { position, node } = nodeOf(shown, "paragraph");
    shown.view.dispatch(shown.state.tr.delete(position + 1, position + node.nodeSize - 1));
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      { parent: "b0", from: 0, to: 1, blocks: [] },
    ]);
  });
});
