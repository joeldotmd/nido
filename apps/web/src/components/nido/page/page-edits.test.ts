import type {
  BlockData,
  EditBlock,
  EditBlockData,
  EditInline,
  EditTableCell,
  PageBlock,
  PageDocument,
  PageEdit,
  PageInline,
} from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Editor, getSchema, type JSONContent } from "@tiptap/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { joinTouchingLists } from "./list-joins";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { fencedAsRead, pageEditsSince } from "./page-edits";
import { loadLanguages, matchingChoices, switchKind } from "./source-kinds";
import { pageExtensions } from "./page-schema";
import { tableData } from "./table-edit-data";
import {
  childBlocks,
  editBlockData,
  editInline,
  isSentAsRead,
  keyOf,
  startChildBlocks,
  stringAttribute,
} from "./tiptap-to-page-blocks";

// Switching finds the languages by name once they have loaded.
beforeAll(async () => {
  await loadLanguages();
});

const schema = getSchema(pageExtensions());

const links: PageLinks = {
  item: ({ path }) => ({ href: `/demo/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

// ---- Pages built by hand, as Core would send them ----

const noRange = { start: 0, end: 0 };

function blockOf(key: string, data: BlockData, children: PageBlock[] = [], range = noRange) {
  return { key, id: null, range, byteRange: range, contentRange: range, data, children };
}

const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
const p = (key: string, ...inline: PageInline[]) => blockOf(key, { type: "paragraph", inline });
const ul = (key: string, ...items: PageBlock[]) =>
  blockOf(key, { type: "list", ordered: false, start: null, marker: "-" }, items);
const li = (key: string, words: string, ...children: PageBlock[]) =>
  blockOf(key, { type: "list-item", checked: null, inline: [text(words)] }, children);
const quote = (key: string, ...children: PageBlock[]) => blockOf(key, { type: "quote" }, children);

function pageOf(blocks: PageBlock[], pageText = ""): PageDocument {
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

/** The editor's document for a Page; `within` is the schema of the editor it's compared in. */
const docOf = (document: PageDocument, within = schema): ProseMirrorNode =>
  within.nodeFromJSON(pageDocumentToTiptap(document, links));

/** Paragraphs `b0` to `b<count - 1>`, each saying its key. */
const paragraphs = (count: number) =>
  Array.from({ length: count }, (_value, index) => p(`b${index}`, text(`b${index}`)));

// ---- What a save does with edits, simplified: blocks as content, keys left out ----

type Content = { exact: string } | { data: EditBlockData; children: Content[] };

type BlocksOf = (node: ProseMirrorNode) => ProseMirrorNode[];

/** A block as the content a save would leave, its blocks counted by `blocksOf`. */
function contentOf(node: ProseMirrorNode, blocksOf: BlocksOf = startChildBlocks): Content {
  if (isSentAsRead(node)) return { exact: stringAttribute(node, "exact") ?? "" };
  const data = node.type.name === "table" ? tableData(node, null) : editBlockData(node);
  if (data === null) throw new Error(`No content for ${node.type.name}`);
  if (data.type === "source") return { data: wholeSource(data, node), children: [] };
  return { data, children: blocksOf(node).map((child) => contentOf(child, blocksOf)) };
}

/** Reconstruct the whole fence for copies. Only continuations can send the body alone. */
function wholeSource(data: EditBlockData, read: ProseMirrorNode | undefined): EditBlockData {
  if (data.type !== "source" || data.name === null) return data;
  const exact = (read === undefined ? null : stringAttribute(read, "exact")) ?? "";
  return fencedAsRead(data, exact.replace(/\{[^}]*\}/u, `{${data.name}}`));
}

/** Count invisible paragraphs only when unchanged from the keyed original. */
function editorBlocksSince(start: ProseMirrorNode): BlocksOf {
  const byKey = new Map<string, ProseMirrorNode>();
  start.descendants((node) => {
    const key = keyOf(node);
    if (key !== null) byKey.set(key, node);
  });
  return (node) =>
    childBlocks(node, (paragraph) => {
      const key = keyOf(paragraph);
      return key !== null && byKey.get(key)?.eq(paragraph) === true;
    });
}

/** A table's data with each kept cell and alignment as the start table's, as Core writes them. */
function withKeptCells(
  data: EditBlockData,
  startTable: ProseMirrorNode | undefined,
): EditBlockData {
  if (data.type !== "table") return data;
  const from = startTable === undefined ? null : tableData(startTable, null);
  return {
    type: "table",
    align: data.align.map((align) => {
      if (align.kind === "new") return align;
      const kept = from?.align[align.column];
      if (kept === undefined) throw new Error(`No start column ${align.column}`);
      return kept;
    }),
    rows: data.rows.map((row) =>
      row.map((cell) => {
        if (cell.kind === "new") return cell;
        const kept = from?.rows[cell.row]?.[cell.column];
        if (kept === undefined) throw new Error(`No start cell ${cell.row}, ${cell.column}`);
        return kept;
      }),
    ),
  };
}

/** The start document with the edits applied, as Core would: positions are the start's. */
function applied(start: ProseMirrorNode, edits: PageEdit[]): Content[] {
  const byKey = new Map<string, ProseMirrorNode>();
  start.descendants((node) => {
    const key = keyOf(node);
    if (key !== null) byKey.set(key, node);
  });
  const fromEdit = (block: EditBlock): Content => {
    switch (block.kind) {
      case "keep": {
        const kept = byKey.get(block.key);
        if (kept === undefined) throw new Error(`No block ${block.key}`);
        return contentOf(kept);
      }
      case "exact":
        return { exact: block.text };
      case "new": {
        const startTable = block.continues === null ? undefined : byKey.get(block.continues);
        return {
          data: wholeSource(withKeptCells(block.data, startTable), startTable),
          children: block.children.map(fromEdit),
        };
      }
    }
  };
  const level = (parent: string | null, blocks: ProseMirrorNode[]): Content[] => {
    const own = edits.filter((edit) => edit.parent === parent).sort((a, b) => a.from - b.from);
    const result: Content[] = [];
    const startBlock = (node: ProseMirrorNode): Content =>
      isSentAsRead(node)
        ? contentOf(node)
        : { ...contentOf(node), children: level(keyOf(node), startChildBlocks(node)) };
    let at = 0;
    for (const edit of own) {
      result.push(...blocks.slice(at, edit.from).map(startBlock));
      result.push(...edit.blocks.map(fromEdit));
      at = edit.to;
    }
    result.push(...blocks.slice(at).map(startBlock));
    return result;
  };
  return level(null, startChildBlocks(start));
}

const isWithin = (key: string, root: string) => key === root || key.startsWith(`${root}.`);

/** Checks the edits as Core does: keys inside their run, each used once, no edits that clash. */
function expectValid(start: ProseMirrorNode, edits: PageEdit[]) {
  const children = new Map<string | null, string[]>();
  const index = (key: string | null, node: ProseMirrorNode) => {
    children.set(
      key,
      startChildBlocks(node).map((child) => keyOf(child) ?? "?"),
    );
    startChildBlocks(node).forEach((child) => index(keyOf(child), child));
  };
  index(null, start);
  const runs = edits.map((edit) => {
    const level = children.get(edit.parent);
    expect(level, `parent ${edit.parent}`).toBeDefined();
    expect(edit.from).toBeLessThanOrEqual(edit.to);
    expect(edit.to).toBeLessThanOrEqual(level?.length ?? 0);
    return level?.slice(edit.from, edit.to) ?? [];
  });
  edits.forEach((edit, editIndex) => {
    const kept: string[] = [];
    const continued: string[] = [];
    const use = (block: EditBlock) => {
      if (block.kind === "exact") return;
      const key = block.kind === "keep" ? block.key : block.continues;
      if (key !== null) {
        expect(
          runs[editIndex]?.some((root) => isWithin(key, root)),
          key,
        ).toBe(true);
        const twice =
          block.kind === "keep"
            ? kept.some((other) => isWithin(key, other) || isWithin(other, key)) ||
              continued.some((other) => isWithin(other, key))
            : continued.includes(key) || kept.some((other) => isWithin(key, other));
        expect(twice, `${key} used twice`).toBe(false);
        (block.kind === "keep" ? kept : continued).push(key);
      }
      if (block.kind === "new") block.children.forEach(use);
    };
    edit.blocks.forEach(use);
  });
  edits.forEach((edit, editIndex) =>
    edits.slice(editIndex + 1).forEach((other, otherIndex) => {
      const insideRun = (inner: PageEdit, outerRun: string[]) =>
        inner.parent !== null && outerRun.some((root) => isWithin(inner.parent ?? "", root));
      const otherRun = runs[editIndex + 1 + otherIndex] ?? [];
      expect(insideRun(edit, otherRun) || insideRun(other, runs[editIndex] ?? [])).toBe(false);
      if (edit.parent !== other.parent) return;
      expect(edit.from < other.to && other.from < edit.to).toBe(false);
      expect(edit.from === other.to || other.from === edit.to).toBe(false);
    }),
  );
}

/** The edits from `start` to `current`, checked, and checked to give `current` once applied. */
function editsBetween(start: ProseMirrorNode, current: ProseMirrorNode): PageEdit[] {
  const edits = pageEditsSince(start, current);
  expectValid(start, edits);
  const blocksOf = editorBlocksSince(start);
  expect(applied(start, edits)).toEqual(blocksOf(current).map((node) => contentOf(node, blocksOf)));
  return edits;
}

// ---- An editor to make changes with, as typing would ----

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

/** The position just before `needle` in the editor's text, or after it with `after`. */
function positionOf(shown: Editor, needle: string, after = false): number {
  let found: number | null = null;
  shown.state.doc.descendants((node, position) => {
    if (found !== null || !node.isText) return found === null;
    const at = (node.text ?? "").indexOf(needle);
    if (at >= 0) found = position + at + (after ? needle.length : 0);
    return true;
  });
  if (found === null) throw new Error(`No "${needle}" in the editor`);
  return found;
}

/** Types `words` just after `needle`. */
const typeAfter = (shown: Editor, needle: string, words: string) =>
  shown
    .chain()
    .insertContentAt(positionOf(shown, needle, true), words)
    .run();

const newParagraph = (words: string, continues: string | null): EditBlock => ({
  kind: "new",
  data: { type: "paragraph", inline: [{ type: "text", value: words }] },
  continues,
  children: [],
});

// ---- Comparing Core's blocks with the editor's ----

type Leaf = { piece: EditInline; marks: string[] };

/** Inline content as pieces, each with the marks around it: nesting order doesn't count. */
function leaves(inline: EditInline[], marks: string[] = []): Leaf[] {
  return inline.flatMap((piece): Leaf[] => {
    switch (piece.type) {
      case "emphasis":
      case "strong":
      case "underline":
      case "strike":
        return leaves(piece.children, [...marks, piece.type].sort());
      case "link": {
        const mark = JSON.stringify([piece.href, piece.title]);
        return leaves(piece.children, [...marks, mark].sort());
      }
      default:
        return [{ piece, marks }];
    }
  });
}

/** Leaves with neighboring text of the same marks joined. */
function joined(inline: EditInline[]): Leaf[] {
  const result: Leaf[] = [];
  for (const leaf of leaves(inline)) {
    const last = result[result.length - 1];
    if (
      last?.piece.type === "text" &&
      leaf.piece.type === "text" &&
      last.marks.join() === leaf.marks.join()
    ) {
      last.piece = { type: "text", value: last.piece.value + leaf.piece.value };
    } else result.push({ ...leaf });
  }
  return result;
}

/** Core's inline content as a save would send it back. */
function coreInline(inline: PageInline[], pageText: string): EditInline[] {
  return inline.map((piece): EditInline => {
    const source = pageText.slice(piece.range.start, piece.range.end);
    switch (piece.type) {
      case "text":
        return { type: "text", value: piece.value };
      case "code":
        return { type: "code", value: piece.value };
      case "emphasis":
      case "strong":
      case "underline":
      case "strike":
        return { type: piece.type, children: coreInline(piece.children, pageText) };
      case "link":
        return {
          type: "link",
          href: piece.href,
          title: piece.rawTitle,
          children: coreInline(piece.children, pageText),
        };
      case "break":
        return { type: "break" };
      case "wiki-link":
      case "image":
      case "html":
        return { type: piece.type, source };
    }
  });
}

type Compared = { exact: string } | { data: unknown; children: Compared[] };

/** Content with inline content as leaves, for comparing. */
function compared(content: Content): Compared {
  if ("exact" in content) return content;
  const { data } = content;
  const cellLeaves = (cell: EditTableCell) => (cell.kind === "new" ? joined(cell.inline) : cell);
  const inline =
    data.type === "paragraph" || data.type === "heading" || data.type === "list-item"
      ? { ...data, inline: joined(data.inline) }
      : data.type === "callout"
        ? { ...data, title: joined(data.title) }
        : data.type === "table"
          ? { ...data, rows: data.rows.map((row) => row.map(cellLeaves)) }
          : data;
  return { data: inline, children: content.children.map(compared) };
}

/** Core's block as the content a save would send back for it. */
function coreContent(block: PageBlock, pageText: string): Content {
  const { data } = block;
  const children = () => block.children.map((child) => coreContent(child, pageText));
  switch (data.type) {
    case "table":
      if (!data.editable) return { exact: pageText.slice(block.range.start, block.range.end) };
      return {
        data: {
          type: "table",
          align: data.align.map((align) => ({ kind: "new", align })),
          rows: data.rows.map((row) =>
            row.map((cell) => ({ kind: "new", inline: coreInline(cell, pageText) })),
          ),
        },
        children: [],
      };
    case "callout":
      return {
        data: { type: "callout", kind: data.kind, title: coreInline(data.title, pageText) },
        children: children(),
      };
    case "colon-fence":
      return {
        data: { type: "colon-fence", name: data.name, argument: data.argument },
        children: children(),
      };
    case "opaque":
      return {
        data: {
          type: "source",
          text: data.text,
          name: data.kind.type === "fence" ? data.kind.name : null,
        },
        children: [],
      };
    case "heading":
      return {
        data: { type: "heading", depth: data.depth, inline: coreInline(data.inline, pageText) },
        children: [],
      };
    case "paragraph":
      return {
        data: { type: "paragraph", inline: coreInline(data.inline, pageText) },
        children: [],
      };
    case "list":
      return {
        data: { type: "list", ordered: data.ordered, start: data.ordered ? data.start : null },
        children: children(),
      };
    case "list-item":
      return {
        data: {
          type: "list-item",
          checked: data.checked,
          inline: coreInline(data.inline, pageText),
        },
        children: children(),
      };
    case "quote":
      return { data: { type: "quote" }, children: children() };
    case "code":
      return { data: { type: "code", lang: data.lang, text: data.text }, children: [] };
    case "thematic-break":
      return { data: { type: "thematic-break" }, children: [] };
  }
}

describe("a Page's blocks, from Core to the editor and back", () => {
  it("every demo Page comes back as it was, and with nothing changed there's nothing to send", () => {
    const documents = Object.values(demoAnswers.documents);
    expect(documents.length).toBeGreaterThan(0);
    for (const document of documents) {
      const start = docOf(document);
      expect(startChildBlocks(start).map((node) => compared(contentOf(node)))).toEqual(
        document.blocks.map((block) => compared(coreContent(block, document.text))),
      );
      // Read again, so no node is shared with the start.
      expect(pageEditsSince(start, docOf(document))).toEqual([]);
    }
  });

  it("a paragraph's marks nest, a longer one outside, and code keeps the marks around it", () => {
    const paragraph = schema.nodeFromJSON({
      type: "paragraph",
      content: [
        { type: "text", text: "a ", marks: [{ type: "bold" }] },
        { type: "text", text: "b", marks: [{ type: "bold" }, { type: "italic" }] },
        { type: "text", text: "c", marks: [{ type: "italic" }, { type: "code" }] },
        { type: "hardBreak" },
        { type: "text", text: "d" },
      ],
    });
    expect(editInline(paragraph)).toEqual([
      {
        type: "strong",
        children: [
          { type: "text", value: "a " },
          { type: "emphasis", children: [{ type: "text", value: "b" }] },
        ],
      },
      { type: "emphasis", children: [{ type: "code", value: "c" }] },
      { type: "break" },
      { type: "text", value: "d" },
    ]);
  });

  it("two marks that start together: the one that runs on longer goes outside", () => {
    const paragraph = schema.nodeFromJSON({
      type: "paragraph",
      content: [
        { type: "text", text: "a", marks: [{ type: "bold" }, { type: "italic" }] },
        { type: "text", text: "b", marks: [{ type: "italic" }] },
      ],
    });
    expect(editInline(paragraph)).toEqual([
      {
        type: "emphasis",
        children: [
          { type: "strong", children: [{ type: "text", value: "a" }] },
          { type: "text", value: "b" },
        ],
      },
    ]);
  });

  it("a box written as text in a list of mixed items comes back as a box", () => {
    const pageText = "";
    const mixed = ul(
      "b0",
      blockOf("b0.0", { type: "list-item", checked: true, inline: [text("done")] }),
      li("b0.1", "plain"),
    );
    const [list] = childBlocks(docOf(pageOf([mixed], pageText)));
    expect(list && childBlocks(list).map((item) => editBlockData(item))).toEqual([
      { type: "list-item", checked: true, inline: [{ type: "text", value: "done" }] },
      { type: "list-item", checked: null, inline: [{ type: "text", value: "plain" }] },
    ]);
  });
});

describe("pageEditsSince", () => {
  it("one change gives one small edit", () => {
    const { shown, start } = editing(pageOf(paragraphs(50)));
    typeAfter(shown, "b20", "!");
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: null, from: 20, to: 21, blocks: [newParagraph("b20!", "b20")] },
    ]);
  });

  it("typing in a list item's text replaces that item only, keeping its blocks", () => {
    const list = ul("b0", li("b0.0", "one"), li("b0.1", "two", p("b0.1.0", text("inside"))));
    const { shown, start } = editing(pageOf([list]));
    typeAfter(shown, "two", "!");
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: "b0",
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "list-item", checked: null, inline: [{ type: "text", value: "two!" }] },
            continues: "b0.1",
            children: [{ kind: "keep", key: "b0.1.0" }],
          },
        ],
      },
    ]);
  });

  it("typing inside a list item or a quote edits only the block typed in", () => {
    const list = ul("b0", li("b0.0", "one", p("b0.0.0", text("inside"))));
    const { shown, start } = editing(pageOf([list, quote("b1", p("b1.0", text("quoted")))]));
    typeAfter(shown, "inside", "!");
    typeAfter(shown, "quoted", "?");
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: "b0.0", from: 0, to: 1, blocks: [newParagraph("inside!", "b0.0.0")] },
      { parent: "b1", from: 0, to: 1, blocks: [newParagraph("quoted?", "b1.0")] },
    ]);
  });

  it("typing in a code block sends its code, with its language", () => {
    const code = blockOf("b1", { type: "code", lang: "ts", text: "let a = 1;" });
    const { shown, start } = editing(pageOf([p("b0", text("above")), code]));
    const end = positionOf(shown, "let a = 1;", true);
    shown.view.dispatch(shown.state.tr.insertText("\n  let b = 2;", end));
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "code", lang: "ts", text: "let a = 1;\n  let b = 2;" },
            continues: "b1",
            children: [],
          },
        ],
      },
    ]);
  });

  it("typing in a block shown as source sends its text as typed, a closed fence's with its name", () => {
    const htmlText = "<details>\n</details>";
    const html = blockOf("b1", {
      type: "opaque",
      reason: "html",
      source: htmlText,
      kind: { type: "html" },
      text: htmlText,
    });
    const math = blockOf("b2", {
      type: "opaque",
      reason: "unsupported-syntax",
      source: ":::{Math}\nx\n:::",
      kind: { type: "fence", name: "Math" },
      text: "x",
    });
    const { shown, start } = editing(pageOf([p("b0", text("above")), html, math]));
    typeAfter(shown, "<details>", "\n  <summary>Door code</summary>");
    typeAfter(shown, "x", " + 1");
    const source = (key: string, words: string, name: string | null): EditBlock => ({
      kind: "new",
      data: { type: "source", text: words, name },
      continues: key,
      children: [],
    });
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 3,
        blocks: [
          source("b1", "<details>\n  <summary>Door code</summary>\n</details>", null),
          source("b2", "x + 1", "Math"),
        ],
      },
    ]);
  });

  it("a copy of a closed fence shown as source goes with its first and closing lines around its text", () => {
    const pageText = "::::{math} Euler\ne = 1\n::::\n";
    const math = blockOf(
      "b0",
      {
        type: "opaque",
        reason: "unsupported-syntax",
        source: pageText.trimEnd(),
        kind: { type: "fence", name: "math" },
        text: "e = 1",
      },
      [],
      { start: 0, end: pageText.length - 1 },
    );
    const { shown, start } = editing(pageOf([math], pageText));
    const copy = shown.state.doc.child(0);
    shown.view.dispatch(shown.state.tr.insert(shown.state.doc.content.size, copy));
    shown.view.dispatch(shown.state.tr.insertText("!", shown.state.doc.content.size - 1));
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 1,
        blocks: [
          {
            kind: "new",
            data: { type: "source", text: "::::{math} Euler\ne = 1!\n::::", name: null },
            continues: null,
            children: [],
          },
        ],
      },
    ]);
  });

  describe("a block switched to another kind or language", () => {
    const math = blockOf("b1", {
      type: "opaque",
      reason: "unsupported-syntax",
      source: ":::{math}\nx = 1\n:::",
      kind: { type: "fence", name: "math" },
      text: "x = 1",
    });
    const code = blockOf("b1", { type: "code", lang: "ts", text: "let a = 1;" });

    /** The blocks the one edit sends after `block`, the Page's second, switched to `label`. */
    function switched(block: PageBlock, label: string) {
      const { shown, start } = editing(pageOf([p("b0", text("above")), block]));
      const [choice] = matchingChoices(label).filter((found) => found.label === label);
      if (choice === undefined) throw new Error(`No choice ${label}.`);
      shown.view.dispatch(switchKind(shown.state, shown.state.doc.child(0).nodeSize, choice));
      return editsBetween(start, shown.state.doc).map((edit) => edit.blocks);
    }

    const continuing = (data: EditBlockData): EditBlock => ({
      kind: "new",
      data,
      continues: "b1",
      children: [],
    });

    it("a Math block as Python goes as a code block that continues the fence", () => {
      expect(switched(math, "Python")).toEqual([
        [continuing({ type: "code", lang: "python", text: "x = 1" })],
      ]);
    });

    it("a Math block as Diagram goes as the same text with the fence named mermaid", () => {
      expect(switched(math, "Diagram")).toEqual([
        [continuing({ type: "source", text: "x = 1", name: "mermaid" })],
      ]);
    });

    it("a code block as Math goes as the fence's body, named math, continuing the code block", () => {
      expect(switched(code, "Math")).toEqual([
        [continuing({ type: "source", text: "let a = 1;", name: "math" })],
      ]);
    });

    it("a code block as Python or Plain text goes with the new language or none", () => {
      expect(switched(code, "Python")).toEqual([
        [continuing({ type: "code", lang: "python", text: "let a = 1;" })],
      ]);
      expect(switched(code, "Plain text")).toEqual([
        [continuing({ type: "code", lang: null, text: "let a = 1;" })],
      ]);
    });

    it("a copy of a block switched to a fence goes whole, its first line with the new name", () => {
      const { shown, start } = editing(pageOf([p("b0", text("above")), code]));
      const [choice] = matchingChoices("Math");
      if (choice === undefined) throw new Error("No Math.");
      shown.view.dispatch(switchKind(shown.state, shown.state.doc.child(0).nodeSize, choice));
      const copy = shown.state.doc.child(1);
      shown.view.dispatch(shown.state.tr.insert(shown.state.doc.content.size, copy));
      const sent = pageEditsSince(start, shown.state.doc).flatMap((edit) => edit.blocks);
      expect(sent.at(-1)).toEqual({
        kind: "new",
        data: { type: "source", text: ":::{math}\nlet a = 1;\n:::", name: null },
        continues: null,
        children: [],
      });
    });
  });

  describe("a copy of a closed fence, its first and closing lines as read", () => {
    it("writes a name with a dollar sign as it is", () => {
      const read = ":::{a$&$1$$b} T\nx\n:::";
      expect(fencedAsRead({ type: "source", text: "x", name: "a$&$1$$b" }, read)).toEqual({
        type: "source",
        text: ":::{a$&$1$$b} T\nx\n:::",
        name: null,
      });
    });

    /** What a copy of `pageText`'s fence sends, put at the Page's end, after `change`. */
    function copySent(
      pageText: string,
      body: string,
      inQuote: boolean,
      change: (shown: Editor, at: number) => void = () => {},
    ) {
      const front = inQuote ? "> " : "";
      const range = { start: front.length, end: pageText.length - 1 };
      const fence = blockOf(
        inQuote ? "b0.0" : "b0",
        {
          type: "opaque",
          reason: "unsupported-syntax",
          source: pageText.slice(range.start, range.end),
          kind: { type: "fence", name: "math" },
          text: body,
        },
        [],
        range,
      );
      const { shown, start } = editing(pageOf([inQuote ? quote("b0", fence) : fence], pageText));
      const fences: ProseMirrorNode[] = [];
      shown.state.doc.descendants((node) => {
        if (node.type.name === "opaque") fences.push(node);
      });
      const [copy] = fences;
      if (copy === undefined) throw new Error("No fence shown.");
      shown.view.dispatch(shown.state.tr.insert(shown.state.doc.content.size, copy));
      change(shown, shown.state.doc.content.size - 1);
      return editsBetween(start, shown.state.doc).flatMap((edit) =>
        edit.blocks.flatMap((block) => (block.kind === "new" ? [block.data] : [])),
      );
    }

    it("in a quote, the closing line goes without the quote's marks", () => {
      expect(copySent("> :::{math}\n> e = 1\n> :::\n", "e = 1", true)).toEqual([
        { type: "source", text: ":::{math}\ne = 1\n:::", name: null },
      ]);
    });

    it.each([
      [
        "at the top",
        "<!-- nido:block-id=0192f0c8-7b1a-7c3e-9d2f-0123456789ab -->\n:::{math}\ne = 1\n:::\n",
        false,
      ],
      [
        "in a quote",
        "> <!-- nido:block-id=0192f0c8-7b1a-7c3e-9d2f-0123456789ab -->\n> :::{math}\n> e = 1\n> :::\n",
        true,
      ],
    ])(
      "with a block ID %s, the first line is the fence's, not the ID's",
      (_, pageText, inQuote) => {
        expect(copySent(pageText, "e = 1", inQuote)).toEqual([
          { type: "source", text: ":::{math}\ne = 1\n:::", name: null },
        ]);
      },
    );

    it("an empty body adds no line", () => {
      expect(copySent(":::{math}\n:::\n", "", false)).toEqual([
        { type: "source", text: ":::{math}\n:::", name: null },
      ]);
    });

    it("a body line of colons as long as the fence's gets one more colon around it", () => {
      const typed = (shown: Editor, at: number) =>
        shown.view.dispatch(shown.state.tr.insertText("\n:::", at));
      expect(copySent(":::{math}\ne = 1\n:::\n", "e = 1", false, typed)).toEqual([
        { type: "source", text: "::::{math}\ne = 1\n:::\n::::", name: null },
      ]);
    });

    it.each(["  :::", " :::", "   :::"])(
      "so does one with up to three spaces before it, %j, which also ends a fence",
      (line) => {
        const typed = (shown: Editor, at: number) =>
          shown.view.dispatch(shown.state.tr.insertText(`\n${line}`, at));
        expect(copySent(":::{math}\ne = 1\n:::\n", "e = 1", false, typed)).toEqual([
          { type: "source", text: `::::{math}\ne = 1\n${line}\n::::`, name: null },
        ]);
      },
    );

    it("a line of colons four spaces in doesn't end the fence, so the fence stays as read", () => {
      const typed = (shown: Editor, at: number) =>
        shown.view.dispatch(shown.state.tr.insertText("\n    :::", at));
      expect(copySent(":::{math}\ne = 1\n:::\n", "e = 1", false, typed)).toEqual([
        { type: "source", text: ":::{math}\ne = 1\n    :::\n:::", name: null },
      ]);
    });
  });

  it("split: the first part continues the block", () => {
    const { shown, start } = editing(pageOf(paragraphs(3)));
    shown
      .chain()
      .setTextSelection(positionOf(shown, "b1") + 1)
      .splitBlock()
      .run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: null, from: 1, to: 2, blocks: [newParagraph("b", "b1"), newParagraph("1", null)] },
    ]);
  });

  it("join: the result continues the first block, and the second goes", () => {
    const { shown, start } = editing(pageOf(paragraphs(4)));
    shown.chain().setTextSelection(positionOf(shown, "b2")).joinBackward().run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: null, from: 1, to: 3, blocks: [newParagraph("b1b2", "b1")] },
    ]);
  });

  it("delete: the block goes", () => {
    const { shown, start } = editing(pageOf(paragraphs(3)));
    const from = positionOf(shown, "b1") - 1;
    shown
      .chain()
      .deleteRange({ from, to: from + 4 })
      .run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: null, from: 1, to: 2, blocks: [] },
    ]);
  });

  it("type change: the heading continues the paragraph", () => {
    const { shown, start } = editing(pageOf(paragraphs(2)));
    shown.chain().setTextSelection(positionOf(shown, "b1")).setNode("heading", { level: 2 }).run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "heading", depth: 2, inline: [{ type: "text", value: "b1" }] },
            continues: "b1",
            children: [],
          },
        ],
      },
    ]);
  });

  it("Shift+Enter in a heading starts a new block, and elsewhere a line break", () => {
    const { shown, start } = editing(pageOf(paragraphs(2)));
    shown.chain().setTextSelection(positionOf(shown, "b1")).setNode("heading", { level: 2 }).run();
    shown
      .chain()
      .setTextSelection(positionOf(shown, "b1", true))
      .run();
    shown.commands.keyboardShortcut("Shift-Enter");
    shown.commands.insertContent("next");
    expect(shown.getJSON().content?.map((block) => block.type)).toEqual([
      "paragraph",
      "heading",
      "paragraph",
    ]);
    expect(editsBetween(start, shown.state.doc)).toHaveLength(1);
    shown
      .chain()
      .setTextSelection(positionOf(shown, "b0", true))
      .run();
    shown.commands.keyboardShortcut("Shift-Enter");
    expect(shown.state.doc.firstChild?.childCount).toBe(2);
  });

  it("a line break in a heading goes as a space, as a heading can't hold one", () => {
    const { shown, start } = editing(pageOf(paragraphs(2)));
    shown.chain().setTextSelection(positionOf(shown, "b1")).setNode("heading", { level: 2 }).run();
    shown
      .chain()
      .setTextSelection(positionOf(shown, "b1", true))
      .setHardBreak()
      .run();
    shown.commands.insertContent("more");
    const [edit] = editsBetween(start, shown.state.doc);
    expect(edit?.blocks).toEqual([
      {
        kind: "new",
        data: { type: "heading", depth: 2, inline: [{ type: "text", value: "b1 more" }] },
        continues: "b1",
        children: [],
      },
    ]);
  });

  it("a heading Core read across two lines goes as one line once edited", () => {
    const heading = (inline: PageInline[]) =>
      blockOf("b0", { type: "heading", depth: 1, anchor: "line-one", inline });
    const emphasis: PageInline = {
      type: "emphasis",
      children: [text("Line one\r\nLine two")],
      range: noRange,
    };
    for (const [inline, expected] of [
      [[text("Line one\nLine two")], [{ type: "text", value: "Line one Line two!" }]],
      [
        [emphasis],
        [{ type: "emphasis", children: [{ type: "text", value: "Line one Line two!" }] }],
      ],
    ] as const) {
      const { shown, start } = editing(pageOf([heading([...inline]), p("b1", text("end"))]));
      typeAfter(shown, "Line two", "!");
      const [edit] = editsBetween(start, shown.state.doc);
      expect(edit?.blocks).toEqual([
        {
          kind: "new",
          data: { type: "heading", depth: 1, inline: expected },
          continues: "b0",
          children: [],
        },
      ]);
      shown.destroy();
    }
  });

  it("indent: the item goes into the one above, kept as it was", () => {
    const list = ul("b0", li("b0.0", "one"), li("b0.1", "two"), li("b0.2", "three"));
    const { shown, start } = editing(pageOf([list]));
    shown.chain().setTextSelection(positionOf(shown, "two")).sinkListItem("listItem").run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: "b0",
        from: 0,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "list-item", checked: null, inline: [{ type: "text", value: "one" }] },
            continues: "b0.0",
            children: [
              {
                kind: "new",
                data: { type: "list", ordered: false, start: null },
                continues: null,
                children: [{ kind: "keep", key: "b0.1" }],
              },
            ],
          },
        ],
      },
    ]);
  });

  it("an empty paragraph isn't sent; once it has text, it's an insert between its neighbors", () => {
    const { shown, start } = editing(pageOf(paragraphs(2)));
    shown
      .chain()
      .setTextSelection(positionOf(shown, "b0", true))
      .splitBlock()
      .run();
    expect(editsBetween(start, shown.state.doc)).toEqual([]);
    shown.chain().insertContent("new").run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: null, from: 1, to: 1, blocks: [newParagraph("new", null)] },
    ]);
  });

  it("an edit left out of a save leaves the others' positions right", () => {
    const { shown, start } = editing(pageOf(paragraphs(8)));
    typeAfter(shown, "b2", "!");
    const from = positionOf(shown, "b6") - 1;
    shown
      .chain()
      .deleteRange({ from, to: from + 4 })
      .run();
    const edits = editsBetween(start, shown.state.doc);
    expect(edits).toHaveLength(2);
    const [typed, deleted] = edits;
    if (typed === undefined || deleted === undefined) throw new Error("Two edits expected");
    const startBlocks = startChildBlocks(start).map((node) => contentOf(node));
    const typedBlock: Content = {
      data: { type: "paragraph", inline: [{ type: "text", value: "b2!" }] },
      children: [],
    };
    // Each alone gives the start with only its own change.
    expect(applied(start, [deleted]).map(compared)).toEqual(
      startBlocks.filter((_block, index) => index !== 6).map(compared),
    );
    expect(applied(start, [typed]).map(compared)).toEqual(
      startBlocks.map((block, index) => (index === 2 ? typedBlock : block)).map(compared),
    );
  });
});

describe("pageEditsSince: moves, blank-looking text and boxes", () => {
  const keep = (key: string): EditBlock => ({ kind: "keep", key });
  /** The start paragraphs in a new order, as the editor would hold them after a move. */
  const reordered = (count: number, order: number[]) => {
    const blocks = paragraphs(count);
    return docOf(pageOf(order.map((index) => blocks[index]!)));
  };

  it("a block moved up keeps its ID, and so do the blocks it passes", () => {
    const list = ul("b2", li("b2.0", "a"), li("b2.1", "b"));
    const blocks = [p("b0", text("First")), p("b1", text("Second")), list, p("b3", text("Last"))];
    const start = docOf(pageOf(blocks));
    const [first, second, third, last] = blocks;
    if (!first || !second || !third || !last) throw new Error("Four blocks expected");
    const current = docOf(pageOf([last, first, second, third]));
    expect(editsBetween(start, current)).toEqual([
      { parent: null, from: 0, to: 4, blocks: [keep("b3"), keep("b0"), keep("b1"), keep("b2")] },
    ]);
  });

  it("a block moved down one place is kept, with the one it passes", () => {
    expect(editsBetween(docOf(pageOf(paragraphs(4))), reordered(4, [1, 0, 2, 3]))).toEqual([
      { parent: null, from: 0, to: 2, blocks: [keep("b1"), keep("b0")] },
    ]);
  });

  it("two moves far apart give two edits, and the blocks between them aren't sent", () => {
    const order = [0, 2, 1, 3, 4, 5, 7, 6, 8, 9];
    expect(editsBetween(docOf(pageOf(paragraphs(10))), reordered(10, order))).toEqual([
      { parent: null, from: 1, to: 3, blocks: [keep("b2"), keep("b1")] },
      { parent: null, from: 6, to: 8, blocks: [keep("b7"), keep("b6")] },
    ]);
  });

  it("a block moved past a changed one keeps its ID, and the changed one continues", () => {
    const blocks = paragraphs(6);
    const start = docOf(pageOf(blocks));
    const moved = [0, 2, 3, 1, 4, 5].map((index) => blocks[index]!);
    moved[1] = p("b2", text("b2!"));
    expect(editsBetween(start, docOf(pageOf(moved)))).toEqual([
      { parent: null, from: 1, to: 4, blocks: [newParagraph("b2!", "b2"), keep("b3"), keep("b1")] },
    ]);
  });

  it("a copied block goes as new content, and the block it was copied from stays", () => {
    const blocks = paragraphs(4);
    const start = docOf(pageOf(blocks));
    const [, second] = blocks;
    if (!second) throw new Error("Four blocks expected");
    const current = docOf(pageOf([p("b0", text("b0!")), second, second, p("b3", text("b3!"))]));
    expect(editsBetween(start, current)).toEqual([
      { parent: null, from: 0, to: 1, blocks: [newParagraph("b0!", "b0")] },
      {
        parent: null,
        from: 2,
        to: 4,
        blocks: [newParagraph("b1", null), newParagraph("b3!", "b3")],
      },
    ]);
  });

  it("a paragraph of a no-break space counts, so later edits land in place", () => {
    const { shown, start } = editing(
      pageOf([p("b0", text("Intro")), p("b1", text("\u00a0")), p("b2", text("Text"))]),
    );
    typeAfter(shown, "Text", " edited");
    shown
      .chain()
      .setTextSelection(positionOf(shown, "edited", true))
      .splitBlock()
      .insertContent("Added")
      .run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 2,
        to: 3,
        blocks: [newParagraph("Text edited", "b2"), newParagraph("Added", null)],
      },
    ]);
  });

  it("a no-break space among a list item's blocks counts too", () => {
    const item = li("b0.0", "item", p("b0.0.0", text("\u00a0")), p("b0.0.1", text("more")));
    const { shown, start } = editing(pageOf([ul("b0", item)]));
    shown
      .chain()
      .setTextSelection(positionOf(shown, "more", true))
      .splitBlock()
      .insertContent("Added")
      .run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: "b0.0", from: 2, to: 2, blocks: [newParagraph("Added", null)] },
    ]);
  });

  it("an item whose own text starts with [x] stays text when edited", () => {
    const list = ul("b0", li("b0.0", "[x] means done"), li("b0.1", "other"));
    const { shown, start } = editing(pageOf([list]));
    typeAfter(shown, "done", " here");
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: "b0",
        from: 0,
        to: 1,
        blocks: [
          {
            kind: "new",
            data: {
              type: "list-item",
              checked: null,
              inline: [{ type: "text", value: "[x] means done here" }],
            },
            continues: "b0.0",
            children: [],
          },
        ],
      },
    ]);
  });

  it("a box written as text in a mixed list is still a box once the item is edited", () => {
    const mixed = ul(
      "b0",
      blockOf("b0.0", { type: "list-item", checked: false, inline: [text("todo")] }),
      li("b0.1", "plain"),
    );
    const { shown, start } = editing(pageOf([mixed]));
    typeAfter(shown, "todo", "!");
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: "b0",
        from: 0,
        to: 1,
        blocks: [
          {
            kind: "new",
            data: { type: "list-item", checked: false, inline: [{ type: "text", value: "todo!" }] },
            continues: "b0.0",
            children: [],
          },
        ],
      },
    ]);
  });
});

describe("pageEditsSince: indent, outdent and what Core counts", () => {
  /** The keys an edit keeps, and the keys of the blocks it sends as new without continuing one. */
  function usedKeys(edits: PageEdit[]) {
    const kept: string[] = [];
    const fresh: string[] = [];
    const visit = (block: EditBlock) => {
      if (block.kind === "keep") kept.push(block.key);
      if (block.kind !== "new") return;
      if (block.continues === null) fresh.push(block.data.type);
      block.children.forEach(visit);
    };
    edits.forEach((edit) => edit.blocks.forEach(visit));
    return { kept, fresh };
  }

  it("outdent: the blocks the item takes with it are kept, with their IDs", () => {
    const inner = ul(
      "b0.0.0",
      li("b0.0.0.0", "b"),
      li("b0.0.0.1", "c", p("b0.0.0.1.0", text("para"))),
      li("b0.0.0.2", "d"),
    );
    const list = ul("b0", li("b0.0", "a", inner), li("b0.1", "z"));
    const { shown, start } = editing(pageOf([list]));
    shown.chain().setTextSelection(positionOf(shown, "b")).liftListItem("listItem").run();
    const edits = editsBetween(start, shown.state.doc);
    const { kept } = usedKeys(edits);
    expect(kept).toEqual(expect.arrayContaining(["b0.0.0.1", "b0.0.0.2"]));
    expect(edits).toHaveLength(1);
  });

  it("lifting an item out of a top-level list keeps the items after it", () => {
    const items = ul(
      "b0",
      li("b0.0", "a"),
      li("b0.1", "b"),
      li("b0.2", "c", p("b0.2.0", text("para"))),
      li("b0.3", "d"),
    );
    const { shown, start } = editing(pageOf([items, p("b1", text("after"))]));
    shown.chain().setTextSelection(positionOf(shown, "b")).liftListItem("listItem").run();
    const list = (continues: string | null, children: EditBlock[]): EditBlock => ({
      kind: "new",
      data: { type: "list", ordered: false, start: null },
      continues,
      children,
    });
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 0,
        to: 1,
        blocks: [
          list("b0", [{ kind: "keep", key: "b0.0" }]),
          newParagraph("b", null),
          list(null, [
            { kind: "keep", key: "b0.2" },
            { kind: "keep", key: "b0.3" },
          ]),
        ],
      },
    ]);
  });

  it("indent under an item with a list: the item and the list's items are kept", () => {
    const list = ul(
      "b0",
      li("b0.0", "a", ul("b0.0.0", li("b0.0.0.0", "x"))),
      li("b0.1", "z", p("b0.1.0", text("para"))),
    );
    const { shown, start } = editing(pageOf([list]));
    shown.chain().setTextSelection(positionOf(shown, "z")).sinkListItem("listItem").run();
    const edits = editsBetween(start, shown.state.doc);
    expect(usedKeys(edits).kept).toEqual(expect.arrayContaining(["b0.0.0.0", "b0.1"]));
    expect(usedKeys(edits).fresh).toEqual([]);
  });

  /** A paragraph that is only a link with no text: the editor shows nothing, Core counts it. */
  const emptyLink = (key: string) =>
    p(key, {
      type: "link",
      href: "x",
      title: null,
      rawTitle: null,
      link: { kind: "external", href: "x" },
      children: [],
      range: noRange,
    });

  it("a paragraph that shows nothing but Core counts keeps later edits in place", () => {
    const { shown, start } = editing(pageOf([emptyLink("b0"), p("b1", text("Text"))]));
    typeAfter(shown, "Text", " edited");
    shown
      .chain()
      .setTextSelection(positionOf(shown, "edited", true))
      .splitBlock()
      .insertContent("Added")
      .run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [newParagraph("Text edited", "b1"), newParagraph("Added", null)],
      },
    ]);
  });

  it("a code span of a space counts too, and a paragraph emptied by typing goes", () => {
    const space: PageInline = { type: "code", value: " ", range: noRange };
    const { shown, start } = editing(
      pageOf([p("b0", space), p("b1", text("gone")), p("b2", text("Text"))]),
    );
    const from = positionOf(shown, "gone");
    shown
      .chain()
      .deleteRange({ from, to: from + 4 })
      .run();
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: null, from: 1, to: 2, blocks: [] },
    ]);
  });

  it("a paragraph of only a line break isn't sent", () => {
    const { shown, start } = editing(pageOf(paragraphs(2)));
    shown
      .chain()
      .setTextSelection(positionOf(shown, "b0", true))
      .splitBlock()
      .setHardBreak()
      .run();
    expect(editsBetween(start, shown.state.doc)).toEqual([]);
  });

  it("ticking a to-do with blocks of its own sends the item with its box", () => {
    const task = (key: string, words: string, ...children: PageBlock[]) =>
      blockOf(key, { type: "list-item", checked: false, inline: [text(words)] }, children);
    const items = [task("b0.0", "one"), task("b0.1", "two", p("b0.1.0", text("note")))];
    const { shown, start } = editing(pageOf([ul("b0", ...items)]));
    const item = shown.state.doc.firstChild?.child(1);
    if (item === undefined) throw new Error("Two items expected");
    shown.view.dispatch(
      shown.state.tr.setNodeMarkup(positionOf(shown, "two") - 2, undefined, {
        ...item.attrs,
        checked: true,
      }),
    );
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: "b0",
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "list-item", checked: true, inline: [{ type: "text", value: "two" }] },
            continues: "b0.1",
            children: [{ kind: "keep", key: "b0.1.0" }],
          },
        ],
      },
    ]);
  });

  it("a numbered list whose first number changed goes back whole, with its number", () => {
    const numbered = blockOf("b0", { type: "list", ordered: true, start: 3, marker: "." }, [
      li("b0.0", "one"),
      li("b0.1", "two"),
    ]);
    const { shown, start } = editing(pageOf([numbered]));
    const list = shown.state.doc.firstChild;
    if (list === null) throw new Error("A list expected");
    shown.view.dispatch(shown.state.tr.setNodeMarkup(0, undefined, { ...list.attrs, start: 7 }));
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 0,
        to: 1,
        blocks: [
          {
            kind: "new",
            data: { type: "list", ordered: true, start: 7 },
            continues: "b0",
            children: [
              { kind: "keep", key: "b0.0" },
              { kind: "keep", key: "b0.1" },
            ],
          },
        ],
      },
    ]);
  });
});

describe("pieces and blocks the editor can't edit", () => {
  const wikiSource = "[[areas/notes|Notes]]";
  const imageSource = "![map](map.png)";
  const htmlSource = "<kbd>";
  /** A paragraph holding a wiki link, an image and inline HTML, and a link with a Nido title. */
  function richPage() {
    const pageText = `${wikiSource} ${imageSource} ${htmlSource} [notes](notes.md "nido:abc")`;
    const at = (source: string) => {
      const start = pageText.indexOf(source);
      return { start, end: start + source.length };
    };
    const inline: PageInline[] = [
      {
        type: "wiki-link",
        target: "areas/notes",
        label: "Notes",
        range: at(wikiSource),
        link: { kind: "item", nestId: "n", path: "areas/notes", id: null, fragment: null },
      },
      text(" "),
      {
        type: "image",
        src: "map.png",
        alt: "map",
        range: at(imageSource),
        link: { kind: "item", nestId: "n", path: "map.png", id: null, fragment: null },
      },
      text(" "),
      { type: "html", value: htmlSource, range: at(htmlSource) },
      text(" "),
      {
        type: "link",
        href: "notes.md",
        title: null,
        rawTitle: "nido:abc",
        link: { kind: "item", nestId: "n", path: "notes.md", id: "abc", fragment: null },
        children: [text("notes")],
        range: noRange,
      },
    ];
    return pageOf([p("b0", ...inline), p("b1", text("after"))], pageText);
  }

  it("an edited paragraph sends them back as written, the link with its title", () => {
    const { shown, start } = editing(richPage());
    typeAfter(shown, "notes", "!");
    const [edit] = editsBetween(start, shown.state.doc);
    expect(edit?.blocks).toEqual([
      {
        kind: "new",
        data: {
          type: "paragraph",
          inline: [
            { type: "wiki-link", source: wikiSource },
            { type: "text", value: " " },
            { type: "image", source: imageSource },
            { type: "text", value: " " },
            { type: "html", source: htmlSource },
            { type: "text", value: " " },
            {
              type: "link",
              href: "notes.md",
              title: "nido:abc",
              children: [{ type: "text", value: "notes" }],
            },
            { type: "text", value: "!" },
          ],
        },
        continues: "b0",
        children: [],
      },
    ]);
  });

  it("the cursor can't go inside a wiki link or inline HTML", () => {
    const { shown } = editing(richPage());
    const leaves: string[] = [];
    shown.state.doc.firstChild?.forEach((node) => {
      if (!node.isText) leaves.push(`${node.type.name}:${String(node.isAtom)}`);
    });
    expect(leaves).toEqual(["nidoWikiLink:true", "nidoImage:true", "nidoHtml:true"]);
  });

  it("a copy's plain text holds a wiki link's label and inline HTML's source", () => {
    const { shown } = editing(richPage());
    shown.commands.selectAll();
    const copied = shown.view.someProp("clipboardTextSerializer", (serialize) =>
      serialize(shown.state.selection.content(), shown.view),
    );
    // The image has no text of its own, as before.
    expect(copied).toBe("Notes  <kbd> notes\n\nafter");
  });

  const table = "| a | b |\n| - | - |\n| 1 | 2 |";

  /** A list whose second item holds a table, two spaces in. */
  function tablePage() {
    const pageText = `- one\n- two\n\n  ${table}\n`;
    const tableStart = pageText.indexOf("|");
    const tableData: BlockData = {
      type: "table",
      align: [null, null],
      editable: false,
      rows: [
        [[text("a")], [text("b")]],
        [[text("1")], [text("2")]],
      ],
    };
    const tableBlock = blockOf("b0.1.0", tableData, [], {
      start: tableStart,
      end: tableStart + table.length,
    });
    return pageOf([ul("b0", li("b0.0", "one"), li("b0.1", "two", tableBlock))], pageText);
  }

  it("a locked block in an edited item comes back as keep", () => {
    const { shown, start } = editing(tablePage());
    typeAfter(shown, "two", "!");
    const [edit] = editsBetween(start, shown.state.doc);
    expect(edit?.blocks).toEqual([
      {
        kind: "new",
        data: { type: "list-item", checked: null, inline: [{ type: "text", value: "two!" }] },
        continues: "b0.1",
        children: [{ kind: "keep", key: "b0.1.0" }],
      },
    ]);
  });

  it("a locked block that's no longer in the start document comes back as its exact text", () => {
    // The editor still has the table (an undo brought it back) after a save that deleted it.
    const { shown } = editing(tablePage());
    const saved = docOf(pageOf([ul("b0", li("b0.0", "one"), li("b0.1", "two"))]), shown.schema);
    const edits = pageEditsSince(saved, shown.state.doc);
    expect(edits).toEqual([
      {
        parent: "b0",
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "list-item", checked: null, inline: [{ type: "text", value: "two" }] },
            continues: "b0.1",
            children: [{ kind: "exact", text: table, front: "  " }],
          },
        ],
      },
    ]);
  });

  it("a nested list copied to the top of the Page goes as new content, and its original stays", () => {
    const inner = ul("b0.0.0", li("b0.0.0.0", "inner"));
    const page = pageOf([
      ul("b0", li("b0.0", "one", inner), li("b0.1", "two")),
      p("b1", text("Para")),
    ]);
    const { shown, start } = editing(page);
    let copy: ProseMirrorNode | null = null;
    shown.state.doc.descendants((node) => {
      if (keyOf(node) === "b0.0.0") copy = node;
      return copy === null;
    });
    if (copy === null) throw new Error("No inner list in the editor");
    shown.view.dispatch(shown.state.tr.insert(0, copy));
    typeAfter(shown, "Para", "!");
    const item = { type: "list-item", checked: null, inline: [{ type: "text", value: "inner" }] };
    expect(editsBetween(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 0,
        to: 0,
        blocks: [
          {
            kind: "new",
            data: { type: "list", ordered: false, start: null },
            continues: null,
            children: [{ kind: "new", data: item, continues: null, children: [] }],
          },
        ],
      },
      { parent: null, from: 1, to: 2, blocks: [newParagraph("Para!", "b1")] },
    ]);
  });

  it("a table copied into a quote above the item that holds it goes as its exact text", () => {
    const pageText = `> intro\n\n- one\n- two\n\n  ${table}\n`;
    const tableStart = pageText.indexOf("|");
    const tableData: BlockData = {
      type: "table",
      align: [null, null],
      editable: false,
      rows: [
        [[text("a")], [text("b")]],
        [[text("1")], [text("2")]],
      ],
    };
    const tableBlock = blockOf("b1.1.0", tableData, [], {
      start: tableStart,
      end: tableStart + table.length,
    });
    const page = pageOf(
      [
        quote("b0", p("b0.0", text("intro"))),
        ul("b1", li("b1.0", "one"), li("b1.1", "two", tableBlock)),
      ],
      pageText,
    );
    const { shown, start } = editing(page);
    let original: ProseMirrorNode | null = null;
    let quoteEnd = 0;
    shown.state.doc.descendants((node, position) => {
      if (keyOf(node) === "b1.1.0") original = node;
      if (keyOf(node) === "b0") quoteEnd = position + node.nodeSize - 1;
      return original === null;
    });
    if (original === null) throw new Error("No table in the editor");
    shown.view.dispatch(shown.state.tr.insert(quoteEnd, original));
    typeAfter(shown, "one", "!");
    expect(editsBetween(start, shown.state.doc)).toEqual([
      { parent: "b0", from: 1, to: 1, blocks: [{ kind: "exact", text: table, front: "  " }] },
      {
        parent: "b1",
        from: 0,
        to: 1,
        blocks: [
          {
            kind: "new",
            data: { type: "list-item", checked: null, inline: [{ type: "text", value: "one!" }] },
            continues: "b1.0",
            children: [],
          },
        ],
      },
    ]);
  });

  it.each([
    ["***x***", ["bold", "italic"], ["italic", "bold"]],
    ["**_x_**", ["bold", "italic"], ["italic", "bold"]],
    ["_**x**_", ["italic", "bold"], ["bold", "italic"]],
  ])(
    "%s that nobody edited comes back as keep, whichever way round the marks are",
    (_name, first, second) => {
      const page = (marks: string[], next: string): JSONContent => ({
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { key: "b0" },
            content: [{ type: "text", text: "x", marks: marks.map((type) => ({ type })) }],
          },
          { type: "paragraph", attrs: { key: "b1" }, content: [{ type: "text", text: next }] },
        ],
      });
      // The next paragraph changed, so the first isn't skipped as part of an unchanged start.
      const start = schema.nodeFromJSON(page(first, "next"));
      const current = schema.nodeFromJSON(page(second, "next!"));
      expect(pageEditsSince(start, current)).toEqual([
        { parent: null, from: 1, to: 2, blocks: [newParagraph("next!", "b1")] },
      ]);
    },
  );
});

describe("pageEditsSince: lists joined once what stood between them goes", () => {
  /** Deletes the top-level block at `index` and joins the lists that then touch, as the editor does. */
  function deleteBetween(shown: Editor, index: number) {
    const { doc } = shown.state;
    let from = 0;
    for (let at = 0; at < index; at++) from += doc.child(at).nodeSize;
    const transaction = shown.state.tr.delete(from, from + doc.child(index).nodeSize);
    joinTouchingLists(transaction, from, from);
    shown.view.dispatch(transaction);
  }

  it("two bullet lists become one, their items kept", () => {
    const { shown, start } = editing(
      pageOf([ul("b0", li("b0.0", "one")), p("b1", text("between")), ul("b2", li("b2.0", "two"))]),
    );
    deleteBetween(shown, 1);
    expect(shown.state.doc.childCount).toBe(1);
    editsBetween(start, shown.state.doc);
  });

  it("a to-do list joined to a bullet list keeps its items as the file has them, boxes too", () => {
    const task = blockOf("b2.0", { type: "list-item", checked: true, inline: [text("done")] });
    const { shown, start } = editing(
      pageOf([ul("b0", li("b0.0", "one")), p("b1", text("between")), ul("b2", task)]),
    );
    deleteBetween(shown, 1);
    const edits = editsBetween(start, shown.state.doc);
    expect(edits[0]?.blocks[0]).toMatchObject({
      continues: "b0",
      children: [
        { kind: "keep", key: "b0.0" },
        { kind: "keep", key: "b2.0" },
      ],
    });
  });
});
