import type {
  EditBlock,
  MergeReport,
  PageBlock,
  PageDocument,
  PageInline,
  PageSaveAnswer,
  PageSaveBody,
  RetakeStretch,
} from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { history, undo } from "@tiptap/pm/history";
import { splitBlock } from "@tiptap/pm/commands";
import { liftListItem, splitListItem } from "@tiptap/pm/schema-list";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { getSchema } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import {
  coreKey,
  generationOf,
  Held,
  PageRefusal,
  PageSaveError,
  relabel,
  savePage,
  startOf,
  withChange,
  withGeneration,
  type PageSaveIo,
  type PageStart,
  type Renamed,
} from "./page-save";
import { PartialSave } from "../save-queue";
import { keyOf, startChildBlocks } from "./tiptap-to-page-blocks";
import { tablePage } from "./table-test-helpers";

const schema = getSchema(pageExtensions());
const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
const block = (key: string, data: PageBlock["data"], children: PageBlock[] = []): PageBlock => ({
  key,
  id: null,
  range: noRange,
  byteRange: noRange,
  contentRange: noRange,
  data,
  children,
});
const p = (key: string, words: string) => block(key, { type: "paragraph", inline: [text(words)] });
const ul = (key: string, ...items: string[]) =>
  block(
    key,
    { type: "list", ordered: false, start: null, marker: "-" },
    items.map((words, index) =>
      block(`${key}.${index}`, { type: "list-item", checked: null, inline: [text(words)] }),
    ),
  );

function pageOf(blocks: PageBlock[], revision = "r0", pageText = "start text"): PageDocument {
  return {
    schema: "nido.page-document.v1",
    pageId: "page-id",
    revision,
    text: pageText,
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks,
  };
}

const docOf = (document: PageDocument): ProseMirrorNode =>
  schema.nodeFromJSON(pageDocumentToTiptap(document, links));

const target = { nestId: "n", path: "notes.md", id: "page-id" };
const startFor = (document: PageDocument) => startOf(document, docOf(document), target);

/** The top-level blocks' keys and their words. */
const shown = (doc: ProseMirrorNode) =>
  startChildBlocks(doc).map((node) => `${keyOf(node) ?? "-"} ${node.textContent}`);

/** `doc` with `words` typed at the end of the top-level block `index`. */
function typedIn(doc: ProseMirrorNode, index: number, words: string): ProseMirrorNode {
  let position = 0;
  for (let at = 0; at <= index; at++) position += doc.child(at).nodeSize;
  return new Transform(doc).insert(position - 1, schema.text(words)).doc;
}

/** `doc` with a paragraph saying `words` put in before top-level block `index`. */
function insertedAt(doc: ProseMirrorNode, index: number, words: string): ProseMirrorNode {
  let position = 0;
  for (let at = 0; at < index; at++) position += doc.child(at).nodeSize;
  const paragraph = schema.nodes.paragraph!.create(null, schema.text(words));
  return new Transform(doc).insert(position, paragraph).doc;
}

/** `doc` without top-level block `index`. */
function deletedAt(doc: ProseMirrorNode, index: number): ProseMirrorNode {
  let position = 0;
  for (let at = 0; at < index; at++) position += doc.child(at).nodeSize;
  return new Transform(doc).delete(position, position + doc.child(index).nodeSize).doc;
}

/** Answers each save with the next answer given, and records what was sent. */
function scripted(answers: PageSaveAnswer[], reads: PageDocument[] = []) {
  const sent: PageSaveBody[] = [];
  const io: PageSaveIo = {
    send: (_nestId, body) => {
      sent.push(body);
      const answer = answers.shift();
      if (!answer) throw new Error("No answer left");
      return Promise.resolve(answer);
    },
    read: () => {
      const read = reads.shift();
      if (!read) throw new Error("No read left");
      return Promise.resolve(read);
    },
    toEditor: (document, within) => within.nodeFromJSON(pageDocumentToTiptap(document, links)),
  };
  return { io, sent };
}

const saved = (
  revision: string,
  retake: RetakeStretch[] = [],
): Extract<PageSaveAnswer, { status: "saved" }> => ({
  status: "saved",
  nestId: "n",
  path: "notes.md",
  revision,
  change: { from: 0, to: 5, text: "saved" },
  retake,
  report: {
    fromOutside: false,
    keptBoth: [],
    kept: [],
    keptAgainstDelete: [],
    tableRows: [],
    strayCellsDropped: 0,
  },
});

describe("keys and their generation", () => {
  it("a key Core gave has generation 0; a counted one carries its own, which Core never sees", () => {
    expect(generationOf("b3.1")).toBe(0);
    expect(withGeneration("b3.1", 0)).toBe("b3.1");
    expect(withGeneration("b3.1", 4)).toBe("4~b3.1");
    expect(generationOf("4~b3.1")).toBe(4);
    expect(coreKey("4~b3.1")).toBe("b3.1");
    expect(coreKey("b3.1")).toBe("b3.1");
  });

  it("a change is made in the start text", () => {
    expect(withChange("start text", { from: 0, to: 5, text: "saved" })).toBe("saved text");
  });
});

const newParagraph = (words: string): EditBlock => ({
  kind: "new",
  data: { type: "paragraph", inline: [{ type: "text", value: words }] },
  continues: null,
  children: [],
});

describe("savePage", () => {
  it("typing in a block sends one edit, and the start keeps its keys and its document", async () => {
    const start = startFor(pageOf([p("b0", "one"), p("b1", "two")]));
    const changes = typedIn(start.doc, 1, "!");
    const { io, sent } = scripted([saved("r1")]);
    const next = await savePage(changes, start, start, io);
    expect(sent).toEqual([
      {
        path: "notes.md",
        id: "page-id",
        revision: "r0",
        edits: [
          {
            parent: null,
            from: 1,
            to: 2,
            blocks: [
              {
                kind: "new",
                data: { type: "paragraph", inline: [{ type: "text", value: "two!" }] },
                continues: "b1",
                children: [],
              },
            ],
          },
        ],
      },
    ]);
    expect(next.revision).toBe("r1");
    expect(next.text).toBe("saved text");
    expect(next.generation).toBe(0);
    expect(next.doc).toBe(changes);
  });

  it("nothing to send answers the start it was given, without a request", async () => {
    const start = startFor(pageOf([p("b0", "one")]));
    const { io, sent } = scripted([]);
    expect(await savePage(start.doc, start, start, io)).toBe(start);
    expect(sent).toEqual([]);
  });

  it("an insert counts the keys again in a new generation, and the next save sends Core's keys", async () => {
    const start = startFor(pageOf([p("b0", "one"), p("b1", "two")]));
    const changes = insertedAt(start.doc, 1, "new");
    const first = scripted([saved("r1")]);
    const next = await savePage(changes, start, start, first.io);
    expect(next.generation).toBe(1);
    expect(shown(next.doc)).toEqual(["1~b0 one", "1~b1 new", "1~b2 two"]);

    const again = scripted([saved("r2")]);
    await savePage(typedIn(next.doc, 2, "!"), next, next, again.io);
    expect(again.sent[0]?.edits).toEqual([
      {
        parent: null,
        from: 2,
        to: 3,
        blocks: [
          {
            kind: "new",
            data: { type: "paragraph", inline: [{ type: "text", value: "two!" }] },
            continues: "b2",
            children: [],
          },
        ],
      },
    ]);
    expect(again.sent[0]?.revision).toBe("r1");
  });

  it("an editor counted again by the save's rename sends the same as the start", async () => {
    const start = startFor(pageOf([p("b0", "one"), p("b1", "two")]));
    const sentDoc = insertedAt(start.doc, 0, "top");
    // Typed while the save was on its way: the editor's document isn't the one that was sent.
    const editor = typedIn(sentDoc, 2, "?");
    const next = await savePage(sentDoc, start, start, scripted([saved("r1")]).io);
    const renamed = next.renames.at(-1);
    if (!renamed) throw new Error("A rename expected");
    const transform = new Transform(editor);
    relabel(transform, renamed);
    expect(shown(transform.doc)).toEqual(["1~b0 top", "1~b1 one", "1~b2 two?"]);
  });

  it("renames applied in turn on one transform keep a held block known through each", () => {
    const start = startFor(pageOf([p("b0", "one"), p("b1", "two"), p("b2", "three")]));
    const [one, two, three] = [0, 1, 2].map((index) => start.doc.child(index));
    const held = new Held();
    held.hold([two!], [two!], "malformed");
    start.written.set(two!, { text: "two", front: "" });
    const paragraph = (key: string, words: string) =>
      schema.nodes.paragraph!.create({ key }, schema.text(words));
    // The first save's answer reads "one" as two blocks, so the blocks after it move.
    const first: Renamed = {
      from: 0,
      to: 1,
      byNode: new WeakMap([
        [two!, "1~b2"],
        [three!, "1~b3"],
      ]),
      byKey: new Map(),
      uncounted: new WeakSet(),
      taken: [{ sent: [one!], blocks: [paragraph("1~b0", "o"), paragraph("1~b1", "ne")] }],
    };
    // The second only counts the keys again.
    const second: Renamed = {
      from: 1,
      to: 2,
      byNode: new WeakMap(),
      byKey: new Map([
        ["1~b0", "2~b0"],
        ["1~b1", "2~b1"],
        ["1~b2", "2~b2"],
        ["1~b3", "2~b3"],
      ]),
      uncounted: new WeakSet(),
      taken: [],
    };
    const transform = new Transform(start.doc);
    relabel(transform, first, start.written, held);
    relabel(transform, second, start.written, held);
    expect(shown(transform.doc)).toEqual(["2~b0 o", "2~b1 ne", "2~b2 two", "2~b3 three"]);
    // The held edit still finds its block, under the node the editor shows now.
    const now = transform.doc.child(2);
    expect(held.groups.map((group) => group.nodes.map((slot) => slot.has(now)))).toEqual([[true]]);
    // And its text as read, so it can go back as it was.
    expect(start.written.known(now)).toEqual({ text: "two", front: "" });
  });

  it("a block that undo brings back with a key from before the save matches nothing", async () => {
    const start = startFor(pageOf([p("b0", "one"), p("b1", "two"), p("b2", "three")]));
    const removed = start.doc.child(1);
    const sentDoc = deletedAt(start.doc, 1);
    const next = await savePage(sentDoc, start, start, scripted([saved("r1")]).io);
    expect(shown(next.doc)).toEqual(["1~b0 one", "1~b1 three"]);
    // Undo puts the old node back, with its old key "b1", which "three" holds now as "1~b1".
    const undone = new Transform(next.doc).insert(next.doc.child(0).nodeSize, removed).doc;
    const again = scripted([saved("r2")]);
    await savePage(undone, next, next, again.io);
    // This Page's blocks have no text they were read from, so it goes as new content.
    expect(again.sent[0]?.edits).toEqual([
      {
        parent: null,
        from: 1,
        to: 1,
        blocks: [
          {
            kind: "new",
            data: { type: "paragraph", inline: [{ type: "text", value: "two" }] },
            continues: null,
            children: [],
          },
        ],
      },
    ]);
  });

  it("undo after a saved delete sends the block back as it was read: its ID line and its Markdown", async () => {
    const id = "<!-- nido:block-id=019a0000-0000-7000-8000-000000000001 -->";
    const pageText = `One __strong__.\n\n${id}\nTwo *em*.\n\n* star\n* item\n\nThree.\n`;
    const at = (part: string) => {
      const from = pageText.indexOf(part);
      return { start: from, end: from + part.length };
    };
    const read = (
      key: string,
      data: PageBlock["data"],
      part: string,
      children: PageBlock[] = [],
    ) => ({
      ...block(key, data, children),
      range: at(part),
    });
    const list = read(
      "b2",
      { type: "list", ordered: false, start: null, marker: "*" },
      "* star\n* item",
      [
        read("b2.0", { type: "list-item", checked: null, inline: [text("star")] }, "* star"),
        read("b2.1", { type: "list-item", checked: null, inline: [text("item")] }, "* item"),
      ],
    );
    const document = pageOf(
      [
        read("b0", { type: "paragraph", inline: [text("One strong.")] }, "One __strong__."),
        read("b1", { type: "paragraph", inline: [text("Two em.")] }, `${id}\nTwo *em*.`),
        list,
        read("b3", { type: "paragraph", inline: [text("Three.")] }, "Three."),
      ],
      "r0",
      pageText,
    );
    const start = startFor(document);
    const second = start.doc.child(1);
    const third = start.doc.child(2);
    // Two blocks deleted and saved: the keys after them move, so they're counted again.
    const sentDoc = deletedAt(deletedAt(start.doc, 2), 1);
    const next = await savePage(sentDoc, start, start, scripted([saved("r1")]).io);
    expect(next.generation).toBe(1);
    // Undo brings both back, as they were.
    const first = next.doc.child(0).nodeSize;
    const undone = new Transform(next.doc).insert(first, [second, third]).doc;
    const again = scripted([saved("r2")]);
    await savePage(undone, next, next, again.io);
    expect(again.sent[0]?.edits).toEqual([
      {
        parent: null,
        from: 1,
        to: 1,
        blocks: [
          { kind: "exact", text: `${id}\nTwo *em*.`, front: "" },
          { kind: "exact", text: "* star\n* item", front: "" },
        ],
      },
    ]);
  });

  it("a block counted again before its delete still goes back as it was read", async () => {
    const pageText = "Top.\n\nKept __as is__.\n";
    const document = pageOf(
      [
        { ...p("b0", "Top."), range: { start: 0, end: 4 } },
        { ...p("b1", "Kept as is."), range: { start: 6, end: pageText.length - 1 } },
      ],
      "r0",
      pageText,
    );
    const start = startFor(document);
    // A save that inserts above moves the key of "Kept as is." from b1 to 1~b2.
    const next = await savePage(
      insertedAt(start.doc, 0, "New"),
      start,
      start,
      scripted([saved("r1")]).io,
    );
    expect(shown(next.doc)).toEqual(["1~b0 New", "1~b1 Top.", "1~b2 Kept as is."]);
    // Then deleted and saved, then brought back by undo: the node with the new key.
    const kept = next.doc.child(2);
    const deleted = deletedAt(next.doc, 2);
    const after = await savePage(deleted, next, next, scripted([saved("r2")]).io);
    const undone = new Transform(after.doc).insert(after.doc.content.size, kept).doc;
    const again = scripted([saved("r3")]);
    await savePage(undone, after, after, again.io);
    expect(again.sent[0]?.edits[0]?.blocks).toEqual([
      { kind: "exact", text: "Kept __as is__.", front: "" },
    ]);
  });

  it("undo after a saved deletion across two paragraphs sends both back as they were read", async () => {
    const id = "<!-- nido:block-id=019a0000-0000-7000-8000-000000000002 -->";
    const pageText = `One __strong__.\n\n${id}\nTwo *em*.\n\nThree.\n`;
    const at = (part: string) => {
      const from = pageText.indexOf(part);
      return { start: from, end: from + part.length };
    };
    const document = pageOf(
      [
        { ...p("b0", "One strong."), range: at("One __strong__.") },
        { ...p("b1", "Two em."), range: at(`${id}\nTwo *em*.`) },
        { ...p("b2", "Three."), range: at("Three.") },
      ],
      "r0",
      pageText,
    );
    const start = startFor(document);
    let state = EditorState.create({ doc: start.doc, plugins: [history()] });
    // From inside the first paragraph to inside the second, deleted: the two join.
    const from = 1 + "One".length;
    const to = start.doc.child(0).nodeSize + 1 + "Two".length;
    state = state.apply(state.tr.delete(from, to));
    expect(shown(state.doc)).toEqual(["b0 One em.", "b2 Three."]);
    const sentDoc = state.doc;
    const next = await savePage(sentDoc, start, start, scripted([saved("r1")]).io);
    // The view counts the editor's keys again outside undo, as `usePageSaving` does.
    const renamed = next.renames.at(-1);
    if (!renamed) throw new Error("A rename expected");
    const relabeled = state.tr.setMeta("addToHistory", false);
    relabel(relabeled, renamed, next.written);
    state = state.apply(relabeled);
    // Undo rebuilds both paragraphs: new nodes, equal to the ones Core sent.
    undo(state, (transaction) => {
      state = state.apply(transaction);
    });
    expect(state.doc.child(1)).not.toBe(start.doc.child(1));
    expect(state.doc.child(1).eq(start.doc.child(1))).toBe(true);
    const again = scripted([saved("r2")]);
    await savePage(state.doc, next, next, again.io);
    expect(again.sent[0]?.edits).toEqual([
      {
        parent: null,
        from: 0,
        to: 1,
        blocks: [
          { kind: "exact", text: "One __strong__.", front: "" },
          { kind: "exact", text: `${id}\nTwo *em*.`, front: "" },
        ],
      },
    ]);
  });

  it("a copy of a block as it was read never goes as its text, so its ID line isn't written twice", async () => {
    const id = "<!-- nido:block-id=019a0000-0000-7000-8000-000000000003 -->";
    const pageText = `${id}\nOnly *once*.\n`;
    const document = pageOf(
      [{ ...p("b0", "Only once."), range: { start: 0, end: pageText.length - 1 } }],
      "r0",
      pageText,
    );
    const start = startFor(document);
    // Copied in the editor: the same node, its key and attributes, twice.
    const copied = new Transform(start.doc).insert(start.doc.content.size, start.doc.child(0)).doc;
    const { io, sent } = scripted([saved("r1")]);
    await savePage(copied, start, start, io);
    expect(JSON.stringify(sent[0]?.edits)).not.toContain("block-id");
  });

  it("what it remembers of the blocks read stays as many as the blocks, however many saves count keys again", async () => {
    const count = 200;
    const lines = Array.from({ length: count }, (_value, index) => `Block __${index}__.`);
    const pageText = `${lines.join("\n\n")}\n`;
    let at = 0;
    const blocks = lines.map((line, index) => {
      const range = { start: at, end: at + line.length };
      at += line.length + 2;
      return { ...p(`b${index}`, `Block ${index}.`), range };
    });
    const start = startFor(pageOf(blocks, "r0", pageText));
    expect(start.written.size).toBe(count);
    const original = start.doc.child(count - 1);

    let latest = start;
    for (let save = 1; save <= 30; save++) {
      // Each save adds a block at the top, so every key after it moves.
      const sentDoc = insertedAt(latest.doc, 0, `New ${save}`);
      const next = await savePage(sentDoc, latest, latest, scripted([saved(`r${save}`)]).io);
      // The view counts the editor's keys again too, as `usePageSaving` does.
      const renamed = next.renames.at(-1);
      if (!renamed) throw new Error("A rename expected");
      relabel(new Transform(sentDoc), renamed, next.written);
      latest = next;
    }
    expect(latest.generation).toBe(30);
    expect(latest.written.size).toBe(count);
    // A block undo rebuilds with a later key is still found by the one Core sent.
    const rebuilt = original.type.create(
      { ...original.attrs, key: "30~b229" },
      original.content,
      original.marks,
    );
    expect(latest.written.get(rebuilt)).toEqual({ text: `Block __${count - 1}__.`, front: "" });
  });

  it("a typed web address Core reads as a link: only its paragraph is taken, not the paragraphs split off with it", async () => {
    const start = startFor(pageOf([p("b0", "Title"), p("b1", "Para.")]));
    // Enter copies a block's key to each paragraph it splits off, so until a save counts them
    // every new paragraph below "Para." carries "b1".
    const para = start.doc.child(1);
    const typed = ["one", "see https://example.com now", "three", "four"].map((words) =>
      para.type.create(para.attrs, schema.text(words)),
    );
    const sentDoc = new Transform(start.doc).insert(start.doc.content.size, typed).doc;
    const link: PageInline = {
      type: "link",
      href: "https://example.com",
      title: null,
      rawTitle: null,
      link: { kind: "external", href: "https://example.com" },
      children: [text("https://example.com")],
      range: noRange,
    };
    const asCoreReads = pageOf(
      [
        p("b0", "Title"),
        p("b1", "Para."),
        p("b2", "one"),
        block("b3", { type: "paragraph", inline: [text("see "), link, text(" now")] }),
        p("b4", "three"),
        p("b5", "four"),
      ],
      "r1",
    );
    const { io } = scripted(
      [saved("r1", [{ parent: null, from: 3, to: 4, sent: 1 }])],
      [asCoreReads],
    );
    const next = await savePage(sentDoc, start, start, io);
    const expected = [
      "1~b0 Title",
      "1~b1 Para.",
      "1~b2 one",
      "1~b3 see https://example.com now",
      "1~b4 three",
      "1~b5 four",
    ];
    expect(shown(next.doc)).toEqual(expected);
    // The editor, counted again by the view, shows the same, with Core's link in place.
    const renamed = next.renames.at(-1);
    if (!renamed) throw new Error("A rename expected");
    const editor = new Transform(sentDoc);
    relabel(editor, renamed, next.written);
    expect(shown(editor.doc)).toEqual(expected);
    expect(
      editor.doc
        .child(3)
        .child(1)
        .marks.map((mark) => mark.type.name),
    ).toContain("nidoLink");
    // And the next save goes as one small edit.
    const again = scripted([saved("r2")]);
    await savePage(typedIn(editor.doc, 5, "!"), next, next, again.io);
    expect(again.sent[0]?.edits).toEqual([
      {
        parent: null,
        from: 5,
        to: 6,
        blocks: [
          {
            kind: "new",
            data: { type: "paragraph", inline: [{ type: "text", value: "four!" }] },
            continues: "b5",
            children: [],
          },
        ],
      },
    ]);
  });

  it("a block goes back as the text it was read from once at most in a save", async () => {
    const id = "<!-- nido:block-id=019a0000-0000-7000-8000-000000000004 -->";
    const pageText = `${id}\nOnly *once*.\n\nOther.\n`;
    const document = pageOf(
      [
        { ...p("b0", "Only once."), range: { start: 0, end: pageText.indexOf("\n\n") } },
        {
          ...p("b1", "Other."),
          range: { start: pageText.indexOf("Other."), end: pageText.length - 1 },
        },
      ],
      "r0",
      pageText,
    );
    const start = startFor(document);
    const read = start.doc.child(0);
    // Two blocks equal to the one read, each under a key of its own, in place of it.
    const twice = [5, 6].map((n) =>
      read.type.create({ ...read.attrs, key: `${n}~b${n}` }, read.content, read.marks),
    );
    const changed = new Transform(start.doc).replaceWith(0, read.nodeSize, twice).doc;
    const { io, sent } = scripted([saved("r1")]);
    await savePage(changed, start, start, io);
    const exact = JSON.stringify(sent[0]?.edits).match(/block-id/g) ?? [];
    expect(exact).toHaveLength(1);
  });

  describe("a callout typed in, removed, and brought back by undo, goes back with its words as a new callout written as it was read", () => {
    const pageText = ":::{tip}\nTip body.\n:::\n\nAfter.\n";
    const at = (part: string) => {
      const from = pageText.indexOf(part);
      return { start: from, end: from + part.length };
    };
    const read = pageOf([
      {
        ...block("b0", { type: "callout", kind: "tip", title: [] }, [
          { ...p("b0.0", "Tip body."), range: at("Tip body.") },
        ]),
        range: at(":::{tip}\nTip body.\n:::"),
      },
      { ...p("b1", "After."), range: at("After.") },
    ]);
    read.text = pageText;
    /** `doc` with "!" typed at the end of the callout's body. */
    const typedIn = (doc: ProseMirrorNode) => {
      const end = doc.child(0).nodeSize - 2;
      return new Transform(doc).insert(end, schema.text("!")).doc;
    };
    const backAsNew = [
      {
        parent: null,
        from: 0,
        to: 0,
        blocks: [
          {
            kind: "new",
            data: {
              type: "callout",
              kind: "tip",
              title: [],
              readFrom: { text: ":::{tip}\nTip body.\n:::", front: "" },
            },
            continues: null,
            children: [
              {
                kind: "new",
                data: { type: "paragraph", inline: [{ type: "text", value: "Tip body.!" }] },
                continues: null,
                children: [],
              },
            ],
          },
        ],
      },
    ];

    it("typed in and removed inside one save", async () => {
      const start = startFor(read);
      const typed = typedIn(start.doc);
      const callout = typed.child(0);
      const first = await savePage(deletedAt(typed, 0), start, start, scripted([saved("r1")]).io);
      const again = scripted([saved("r2")]);
      await savePage(new Transform(first.doc).insert(0, callout).doc, first, first, again.io);
      expect(again.sent[0]?.edits).toEqual(backAsNew);
    });

    it("typed in and saved, removed and saved, then undone", async () => {
      const start = startFor(read);
      const first = await savePage(typedIn(start.doc), start, start, scripted([saved("r1")]).io);
      const callout = first.doc.child(0);
      const second = await savePage(
        deletedAt(first.doc, 0),
        first,
        first,
        scripted([saved("r2")]).io,
      );
      const again = scripted([saved("r3")]);
      await savePage(new Transform(second.doc).insert(0, callout).doc, second, second, again.io);
      expect(again.sent[0]?.edits).toEqual(backAsNew);
    });
  });

  describe("a named block typed in, removed, and brought back by undo, goes back with its words as a new named block written as it was read", () => {
    const source = ":::{details} More\n:open:\n\nBody.\n:::";
    const pageText = `${source}\n\nAfter.\n`;
    const at = (part: string) => {
      const from = pageText.indexOf(part);
      return { start: from, end: from + part.length };
    };
    const read = pageOf([
      {
        ...block("b0", { type: "colon-fence", name: "details", argument: "More" }, [
          { ...p("b0.0", "Body."), range: at("Body.") },
        ]),
        range: at(source),
      },
      { ...p("b1", "After."), range: at("After.") },
    ]);
    read.text = pageText;
    const typedIn = (doc: ProseMirrorNode) => {
      const end = doc.child(0).nodeSize - 2;
      return new Transform(doc).insert(end, schema.text("!")).doc;
    };
    const backAsNew = [
      {
        parent: null,
        from: 0,
        to: 0,
        blocks: [
          {
            kind: "new",
            data: {
              type: "colon-fence",
              name: "details",
              argument: "More",
              readFrom: { text: source, front: "" },
            },
            continues: null,
            children: [
              {
                kind: "new",
                data: { type: "paragraph", inline: [{ type: "text", value: "Body.!" }] },
                continues: null,
                children: [],
              },
            ],
          },
        ],
      },
    ];

    it("typed in and removed inside one save", async () => {
      const start = startFor(read);
      const named = typedIn(start.doc).child(0);
      const first = await savePage(
        deletedAt(typedIn(start.doc), 0),
        start,
        start,
        scripted([saved("r1")]).io,
      );
      const again = scripted([saved("r2")]);
      await savePage(new Transform(first.doc).insert(0, named).doc, first, first, again.io);
      expect(again.sent[0]?.edits).toEqual(backAsNew);
    });

    it("typed in and saved, removed and saved, then undone", async () => {
      const start = startFor(read);
      const first = await savePage(typedIn(start.doc), start, start, scripted([saved("r1")]).io);
      const named = first.doc.child(0);
      const second = await savePage(
        deletedAt(first.doc, 0),
        first,
        first,
        scripted([saved("r2")]).io,
      );
      const again = scripted([saved("r3")]);
      await savePage(new Transform(second.doc).insert(0, named).doc, second, second, again.io);
      expect(again.sent[0]?.edits).toEqual(backAsNew);
    });

    it("removed and saved, undone, then typed in", async () => {
      const start = startFor(read);
      const named = start.doc.child(0);
      const first = await savePage(
        deletedAt(start.doc, 0),
        start,
        start,
        scripted([saved("r1")]).io,
      );
      const back = new Transform(first.doc).insert(0, named).doc;
      const again = scripted([saved("r2")]);
      await savePage(typedIn(back), first, first, again.io);
      expect(again.sent[0]?.edits).toEqual(backAsNew);
    });
  });

  it("an empty paragraph Enter split off, saved with the words before it, isn't a block Core has", async () => {
    const start = startFor(pageOf([p("b0", "First."), p("b1", "Second.")]));
    // Words, then Enter: the empty paragraph carries the key of the block it was split from.
    const first = start.doc.child(0);
    const typed = new Transform(start.doc).insert(first.nodeSize - 1, schema.text(" a")).doc;
    const split = first.type.create(first.attrs);
    const sentDoc = new Transform(typed).insert(typed.child(0).nodeSize, split).doc;
    const next = await savePage(sentDoc, start, start, scripted([saved("r1")]).io);
    // Still there, with no key: not a block of the new start.
    expect(next.doc.childCount).toBe(3);
    expect(keyOf(next.doc.child(1))).toBeNull();
    expect(shown(next.doc)).toEqual(["1~b0 First. a", "1~b1 Second."]);
    // Words typed in it later go as a new block between the two, which Core takes.
    const again = scripted([saved("r2")]);
    await savePage(typedIn(next.doc, 1, "more"), next, next, again.io);
    expect(again.sent[0]?.edits).toEqual([
      { parent: null, from: 1, to: 1, blocks: [newParagraph("more")] },
    ]);
  });

  describe("Enter twice inside a list", () => {
    /** `doc` after Enter twice at the end of the text `words` in a list: an empty paragraph splits it. */
    function enterTwice(doc: ProseMirrorNode, words: string): ProseMirrorNode {
      let at = 0;
      doc.descendants((node, position) => {
        if (node.isText && node.text === words) at = position + words.length;
        return at === 0;
      });
      let state = EditorState.create({ doc, selection: TextSelection.create(doc, at) });
      const run = (command: ReturnType<typeof liftListItem>) =>
        command(state, (transaction) => (state = state.apply(transaction)));
      run(splitListItem(schema.nodes.listItem!));
      run(liftListItem(schema.nodes.listItem!));
      return state.doc;
    }
    /** `doc` with `words` typed in its first empty paragraph. */
    function typedInEmpty(doc: ProseMirrorNode, words: string): ProseMirrorNode {
      let at = -1;
      doc.descendants((node, position) => {
        if (at < 0 && node.type.name === "paragraph" && node.content.size === 0) at = position + 1;
        return at < 0;
      });
      return new Transform(doc).insert(at, schema.text(words)).doc;
    }

    it("sends nothing while the empty paragraph splits it: the file keeps it one list", async () => {
      const start = startFor(pageOf([ul("b0", "a", "b", "c")]));
      const split = enterTwice(start.doc, "a");
      expect(split.childCount).toBe(3);
      const { io, sent } = scripted([]);
      expect(await savePage(split, start, start, io)).toBe(start);
      expect(sent).toEqual([]);
    });

    it("words typed in it after the pause go between two lists, and the items keep their keys", async () => {
      const start = startFor(pageOf([ul("b0", "a", "b", "c")]));
      const split = enterTwice(start.doc, "a");
      expect(await savePage(split, start, start, scripted([]).io)).toBe(start);
      const { io, sent } = scripted([saved("r1")]);
      const next = await savePage(typedInEmpty(split, "mid"), start, start, io);
      expect(sent[0]?.edits).toEqual([
        {
          parent: null,
          from: 0,
          to: 1,
          blocks: [
            {
              kind: "new",
              data: { type: "list", ordered: false, start: null },
              continues: "b0",
              children: [{ kind: "keep", key: "b0.0" }],
            },
            newParagraph("mid"),
            {
              kind: "new",
              data: { type: "list", ordered: false, start: null },
              continues: null,
              children: [
                { kind: "keep", key: "b0.1" },
                { kind: "keep", key: "b0.2" },
              ],
            },
          ],
        },
      ]);
      expect(shown(next.doc)).toEqual(["1~b0 a", "1~b1 mid", "1~b2 bc"]);
    });

    it("saved with a change elsewhere, sends only that change, and the split comes later", async () => {
      const start = startFor(pageOf([ul("b0", "a", "b", "c"), p("b1", "after")]));
      const split = enterTwice(start.doc, "a");
      const changes = typedIn(split, 3, "!");
      const { io, sent } = scripted([saved("r1")]);
      const next = await savePage(changes, start, start, io);
      expect(sent[0]?.edits).toEqual([
        {
          parent: null,
          from: 1,
          to: 2,
          blocks: [
            {
              kind: "new",
              data: { type: "paragraph", inline: [{ type: "text", value: "after!" }] },
              continues: "b1",
              children: [],
            },
          ],
        },
      ]);
      const again = scripted([saved("r2")]);
      await savePage(typedInEmpty(changes, "mid"), next, next, again.io);
      expect(again.sent[0]?.edits).toMatchObject([
        { parent: null, from: 0, to: 1, blocks: [{ continues: "b0" }, newParagraph("mid"), {}] },
      ]);
    });
    it("with a refused edit below it, the split saves once typed in, and the refused block waits", async () => {
      const start = startFor(pageOf([ul("b0", "a", "b", "c"), p("b1", "after")]));
      const split = enterTwice(start.doc, "a");
      const changes = typedIn(split, 3, "!");
      // The split waits as one list; the only edit, the paragraph below, is refused.
      const first = scripted([
        { status: "refused", refused: [{ edit: 0, reason: "malformed", message: "No." }] },
      ]);
      const refused = await savePage(changes, start, start, first.io).catch(
        (error: unknown) => error,
      );
      if (!(refused instanceof PartialSave)) throw new Error("Expected a partial save");
      expect(first.sent).toHaveLength(1);
      expect(first.sent[0]?.edits).toMatchObject([{ parent: null, from: 1, to: 2 }]);
      // Words in the empty paragraph: the split goes, and the refused block is left out.
      const typed = typedInEmpty(changes, "mid");
      const second = scripted([saved("r1")]);
      const after = await savePage(typed, refused.start, refused.start, second.io).catch(
        (error: unknown) => error,
      );
      expect(second.sent).toHaveLength(1);
      expect(second.sent[0]?.edits).toEqual([
        {
          parent: null,
          from: 0,
          to: 1,
          blocks: [
            {
              kind: "new",
              data: { type: "list", ordered: false, start: null },
              continues: "b0",
              children: [{ kind: "keep", key: "b0.0" }],
            },
            newParagraph("mid"),
            {
              kind: "new",
              data: { type: "list", ordered: false, start: null },
              continues: null,
              children: [
                { kind: "keep", key: "b0.1" },
                { kind: "keep", key: "b0.2" },
              ],
            },
          ],
        },
      ]);
      // Still not saved, and still marked as such.
      if (!(after instanceof PartialSave) || !(after.reason instanceof PageRefusal)) {
        throw new Error("Expected a partial save with a refusal");
      }
      expect(after.reason.refused.map((block) => block.nodes[0]?.textContent)).toEqual(["after!"]);
      expect(shown(after.start.doc)).toEqual(["1~b0 a", "1~b1 mid", "1~b2 bc", "1~b3 after"]);
      // Ctrl/⌘+S tries it again, on its own: the same changes, counted forward to the new start.
      const third = scripted([saved("r2")]);
      await savePage(typed, refused.start, after.start, third.io, { includeHeld: true });
      expect(third.sent[0]?.edits).toMatchObject([
        { parent: null, from: 3, to: 4, blocks: [{ data: { inline: [{ value: "after!" }] } }] },
      ]);
    });
  });

  describe("words typed while a save is under way", () => {
    /** A save whose answer comes only when `answer` is called; records what was sent. */
    function held() {
      const sent: PageSaveBody[] = [];
      let answer: (value: PageSaveAnswer) => void = () => undefined;
      const io: PageSaveIo = {
        ...scripted([]).io,
        send: (_nestId, body) => {
          sent.push(body);
          return new Promise((resolve) => (answer = resolve));
        },
      };
      return { io, sent, answer: (value: PageSaveAnswer) => answer(value) };
    }
    /** An editor at `doc`, with its cursor at the end of the text `words`. */
    function editorAt(doc: ProseMirrorNode, words: string) {
      let at = -1;
      doc.descendants((node, position) => {
        if (node.isText && node.text === words) at = position + words.length;
        return at < 0;
      });
      let state = EditorState.create({ doc, selection: TextSelection.create(doc, at) });
      const dispatch = (transaction: Transaction) => (state = state.apply(transaction));
      return {
        state: () => state,
        type: (letters: string) => dispatch(state.tr.insertText(letters)),
        run: (command: (state: EditorState, dispatch: (t: Transaction) => void) => boolean) =>
          command(state, dispatch),
        /** The save's answer taken in, as the view takes it: keys counted again, the cursor kept. */
        take: (renamed: Renamed | undefined, written: PageStart["written"]) => {
          if (!renamed) return;
          const transaction = state.tr;
          relabel(transaction, renamed, written);
          dispatch(transaction);
        },
      };
    }

    it("in a new paragraph: the editor and the next save keep the words in the order typed", async () => {
      const start = startFor(pageOf([p("b0", "Plain."), p("b1", "A para"), p("b2", "After.")]));
      const editor = editorAt(start.doc, "A para");
      editor.type(" here");
      editor.run(splitBlock);
      editor.type("More");
      // The save goes with "More", and its answer is held.
      const save = held();
      const saving = savePage(editor.state().doc, start, start, save.io);
      editor.run(splitBlock);
      editor.type("O");
      save.answer(saved("r1"));
      const next = await saving;
      editor.take(next.renames.at(-1), next.written);
      editor.type("ut.");
      expect(shown(editor.state().doc).map((line) => line.split(" ").slice(1).join(" "))).toEqual([
        "Plain.",
        "A para here",
        "More",
        "Out.",
        "After.",
      ]);
      const again = scripted([saved("r2")]);
      await savePage(editor.state().doc, next, next, again.io);
      // "More" went as a new block carrying the key Enter copied, so it goes again with "Out.",
      // in the order typed.
      expect(again.sent[0]?.edits).toEqual([
        { parent: null, from: 2, to: 3, blocks: [newParagraph("More"), newParagraph("Out.")] },
      ]);
    });

    it("out of a list, sent while the empty item Enter made was still in it: the same", async () => {
      const start = startFor(pageOf([p("b0", "Plain."), ul("b1", "A item"), p("b2", "After.")]));
      const editor = editorAt(start.doc, "A item");
      const item = schema.nodes.listItem!;
      editor.type(" here");
      editor.run(splitListItem(item));
      editor.type("More");
      editor.run(splitListItem(item));
      // The save goes with the empty item, and its answer is held.
      const save = held();
      const saving = savePage(editor.state().doc, start, start, save.io);
      // Enter on the empty item takes it out of the list, and words go in it.
      editor.run(liftListItem(item));
      editor.type("O");
      save.answer(saved("r1"));
      const next = await saving;
      editor.take(next.renames.at(-1), next.written);
      editor.type("ut.");
      const doc = editor.state().doc;
      expect(doc.child(1).textContent).toBe("A item hereMore");
      expect(doc.child(2).textContent).toBe("Out.");
      const again = scripted([saved("r2")]);
      await savePage(doc, next, next, again.io);
      // The empty item the first save wrote goes, and "Out." follows the list.
      expect(again.sent[0]?.edits).toEqual([
        { parent: "b1", from: 2, to: 3, blocks: [] },
        { parent: null, from: 2, to: 2, blocks: [newParagraph("Out.")] },
      ]);
    });
  });

  it("a mixed list that loses its plain item sends only the deletion", async () => {
    const mixed = block("b0", { type: "list", ordered: false, start: null, marker: "-" }, [
      block("b0.0", { type: "list-item", checked: null, inline: [text("plain")] }),
      block("b0.1", { type: "list-item", checked: true, inline: [text("done")] }),
      block("b0.2", { type: "list-item", checked: false, inline: [text("todo")] }),
    ]);
    const start = startFor(pageOf([mixed]));
    const plain = start.doc.child(0).child(0);
    const removed = new Transform(start.doc).delete(1, 1 + plain.nodeSize);
    const { io, sent } = scripted([saved("r1")]);
    await savePage(removed.doc, start, start, io);
    expect(sent[0]?.edits).toEqual([{ parent: "b0", from: 0, to: 1, blocks: [] }]);
  });

  it("one bullet made a to-do sends only that item", async () => {
    const bullets = block("b0", { type: "list", ordered: false, start: null, marker: "*" }, [
      block("b0.0", { type: "list-item", checked: null, inline: [text("one")] }),
      block("b0.1", { type: "list-item", checked: null, inline: [text("two")] }),
    ]);
    const start = startFor(pageOf([bullets]));
    const second = 1 + start.doc.child(0).child(0).nodeSize;
    const boxed = new Transform(start.doc).setNodeAttribute(second, "checked", false);
    const { io, sent } = scripted([saved("r1")]);
    await savePage(boxed.doc, start, start, io);
    expect(sent[0]?.edits).toEqual([
      {
        parent: "b0",
        from: 1,
        to: 2,
        blocks: [
          expect.objectContaining({
            continues: "b0.1",
            data: { type: "list-item", checked: false, inline: [{ type: "text", value: "two" }] },
          }),
        ],
      },
    ]);
  });

  it("changes made on an older start are counted forward to the newest", async () => {
    const start = startFor(pageOf([p("b0", "one"), p("b1", "two")]));
    const sentDoc = insertedAt(start.doc, 0, "top");
    const latest = await savePage(sentDoc, start, start, scripted([saved("r1")]).io);
    // The view went before it could take the answer: the next changes still carry the old keys.
    const later = typedIn(sentDoc, 2, "!");
    const again = scripted([saved("r2")]);
    await savePage(later, start, latest, again.io);
    expect(again.sent[0]).toMatchObject({
      revision: "r1",
      edits: [{ parent: null, from: 2, to: 3, blocks: [{ kind: "new", continues: "b2" }] }],
    });
  });

  it("'send the start text' sends the same save again with it", async () => {
    const start = startFor(pageOf([p("b0", "one")]));
    const { io, sent } = scripted([{ status: "send-start-text" }, saved("r1")]);
    await savePage(typedIn(start.doc, 0, "!"), start, start, io);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.startText).toBeUndefined();
    expect(sent[1]).toMatchObject({ startText: "start text", startBom: false, revision: "r0" });
  });

  it("'changed again' is tried three times, then the save fails", async () => {
    const start = startFor(pageOf([p("b0", "one")]));
    const changedAgain: PageSaveAnswer = { status: "changed-again" };
    const { io, sent } = scripted([changedAgain, changedAgain, changedAgain]);
    await expect(savePage(typedIn(start.doc, 0, "!"), start, start, io)).rejects.toThrow(
      PageSaveError,
    );
    expect(sent).toHaveLength(3);
  });

  it.each<PageSaveAnswer>([
    { status: "read-only" },
    { status: "not-permitted" },
    { status: "not-found" },
    { status: "refused", refused: [{ edit: 0, reason: "cannot-write", message: "No." }] },
  ])("'$status' fails the save, with the answer", async (answer) => {
    const start = startFor(pageOf([p("b0", "one")]));
    const failed = savePage(typedIn(start.doc, 0, "!"), start, start, scripted([answer]).io);
    await expect(failed).rejects.toMatchObject({ answer });
  });

  it("'start-text-mismatch' reads the file again and sends its text, while it's at the same revision", async () => {
    const start = startFor(pageOf([p("b0", "one")]));
    const { io, sent } = scripted(
      [{ status: "start-text-mismatch" }, saved("r1")],
      [pageOf([p("b0", "one")], "r0", "the file's text")],
    );
    const next = await savePage(typedIn(start.doc, 0, "!"), start, start, io);
    expect(next.revision).toBe("r1");
    expect(sent[1]).toMatchObject({
      revision: "r0",
      startText: "the file's text",
      startBom: false,
    });
  });

  it("'start-text-mismatch' fails the save when the file read again is at another revision", async () => {
    const start = startFor(pageOf([p("b0", "one")]));
    const answer = { status: "start-text-mismatch" } as const;
    const { io, sent } = scripted([answer], [pageOf([p("b0", "changed")], "r9")]);
    await expect(savePage(typedIn(start.doc, 0, "!"), start, start, io)).rejects.toMatchObject({
      answer,
    });
    expect(sent).toHaveLength(1);
  });

  it("leaves out an edit Core refuses, saves the rest, and keeps the refused block unsaved", async () => {
    const start = startFor(pageOf([p("b0", "one"), p("b1", "two"), p("b2", "three")]));
    const typed = typedIn(typedIn(start.doc, 0, "!"), 2, "?");
    const { io, sent } = scripted([
      { status: "refused", refused: [{ edit: 1, reason: "malformed", message: "No." }] },
      saved("r1"),
    ]);
    const failed = savePage(typed, start, start, io);
    await expect(failed).rejects.toBeInstanceOf(PartialSave);
    const partial = await failed.catch((error: unknown) => error);
    if (!(partial instanceof PartialSave) || !(partial.reason instanceof PageRefusal)) {
      throw new Error("Expected a partial save with a refusal");
    }
    // The second send has only the first edit.
    expect(sent[0]?.edits).toHaveLength(2);
    expect(sent[1]?.edits).toEqual([sent[0]?.edits[0]]);
    // The new start has the saved edit, and the refused block as it was read.
    expect(partial.start.revision).toBe("r1");
    expect(startChildBlocks(partial.start.doc).map((node) => node.textContent)).toEqual([
      "one!",
      "two",
      "three",
    ]);
    expect(partial.reason.refused).toEqual([{ nodes: [typed.child(2)], reason: "malformed" }]);
    // Unchanged, it waits: the next save sends nothing for it, and says it's still not saved.
    const { io: idle, sent: none } = scripted([]);
    const waiting = await savePage(typed, partial.start, partial.start, idle).catch(
      (error: unknown) => error,
    );
    expect(none).toHaveLength(0);
    expect(waiting instanceof PartialSave && waiting.reason).toBeInstanceOf(PageRefusal);
    // Ctrl/⌘+S tries it again.
    const { io: next, sent: again } = scripted([saved("r2")]);
    await savePage(typed, partial.start, partial.start, next, { includeHeld: true });
    expect(again[0]?.edits).toHaveLength(1);
    expect(again[0]?.edits[0]).toMatchObject({ from: 2, to: 3 });
  });

  it("after a refused new paragraph, saves what's typed beside it without copying the block above", async () => {
    const start = startFor(pageOf([p("b0", "One."), p("b1", "Two."), p("b2", "Three.")]));
    // Enter after "One.": the new paragraph carries "One."'s key, as a split does.
    const split = (doc: ProseMirrorNode, after: number, words: string) => {
      let position = 0;
      for (let at = 0; at <= after; at++) position += doc.child(at).nodeSize;
      const paragraph = schema.nodes.paragraph!.create(doc.child(after).attrs, schema.text(words));
      return new Transform(doc).insert(position, paragraph).doc;
    };
    const withNew = split(start.doc, 0, "NEW para");
    expect(keyOf(withNew.child(1))).toBe(keyOf(withNew.child(0)));
    const refusedOnce = await savePage(
      withNew,
      start,
      start,
      scripted([{ status: "refused", refused: [{ edit: 0, reason: "malformed", message: "No." }] }])
        .io,
    ).catch((error: unknown) => error);
    if (!(refusedOnce instanceof PartialSave)) throw new Error("Expected a partial save");
    const held = refusedOnce.start;
    expect(startChildBlocks(held.doc).map((node) => node.textContent)).toEqual([
      "One.",
      "Two.",
      "Three.",
    ]);

    // Words in the block below, then in the block above: each save sends only what was typed.
    const texts = (body: PageSaveBody | undefined) =>
      JSON.stringify(body?.edits ?? []).match(/"value":"[^"]*"/g) ?? [];
    for (const [typed, expected] of [
      [typedIn(withNew, 2, " b"), ['"value":"Two. b"']],
      [typedIn(withNew, 0, " a"), ['"value":"One. a"']],
    ] as const) {
      const { io, sent } = scripted([saved("r1")]);
      const after = await savePage(typed, held, held, io).catch((error: unknown) => error);
      expect(sent).toHaveLength(1);
      expect(texts(sent[0])).toEqual(expected);
      // The new paragraph still waits, marked.
      expect(after).toBeInstanceOf(PartialSave);
      const refusal = after instanceof PartialSave ? after.reason : null;
      expect(
        refusal instanceof PageRefusal && refusal.refused.map((r) => r.nodes[0]?.textContent),
      ).toEqual(["NEW para"]);
    }

    // Two new paragraphs in a row, both refused: no copies either.
    const two = split(withNew, 1, "NEWER");
    const refusedTwo = await savePage(
      two,
      start,
      start,
      scripted([{ status: "refused", refused: [{ edit: 0, reason: "malformed", message: "No." }] }])
        .io,
    ).catch((error: unknown) => error);
    if (!(refusedTwo instanceof PartialSave)) throw new Error("Expected a partial save");
    const { io, sent } = scripted([saved("r1")]);
    await savePage(typedIn(two, 3, " b"), refusedTwo.start, refusedTwo.start, io).catch(() => {});
    expect(texts(sent[0])).toEqual(['"value":"Two. b"']);
  });

  it("after a refused paragraph added above a block, saves what's typed elsewhere without copying that block", async () => {
    const start = startFor(pageOf([p("b0", "One."), p("b1", "Two."), p("b2", "Three.")]));
    // Enter at the start of a block: the new paragraph above it carries its key and comes first.
    const above = (doc: ProseMirrorNode, index: number, words: string) => {
      let position = 0;
      for (let at = 0; at < index; at++) position += doc.child(at).nodeSize;
      const paragraph = schema.nodes.paragraph!.create(doc.child(index).attrs, schema.text(words));
      return new Transform(doc).insert(position, paragraph).doc;
    };
    const texts = (body: PageSaveBody | undefined) =>
      JSON.stringify(body?.edits ?? []).match(/"value":"[^"]*"/g) ?? [];
    for (const { index, typedAt, expected } of [
      // Above "Two.", then words in "Three.".
      { index: 1, typedAt: 3, expected: ['"value":"Three. c"'] },
      // Above "One.", at the top of the Page, then words in "Three.".
      { index: 0, typedAt: 3, expected: ['"value":"Three. c"'] },
      // Above "Three.", the last block, then words in "One.".
      { index: 2, typedAt: 0, expected: ['"value":"One. c"'] },
    ]) {
      const withNew = above(start.doc, index, "NEW above");
      expect(keyOf(withNew.child(index))).toBe(keyOf(withNew.child(index + 1)));
      const refusedOnce = await savePage(
        withNew,
        start,
        start,
        scripted([
          { status: "refused", refused: [{ edit: 0, reason: "malformed", message: "No." }] },
        ]).io,
      ).catch((error: unknown) => error);
      if (!(refusedOnce instanceof PartialSave)) throw new Error("Expected a partial save");
      const held = refusedOnce.start;

      // Nothing else typed, as when the page is left: nothing is sent.
      const { io: idle, sent: idleSent } = scripted([saved("r1")]);
      const waited = await savePage(withNew, held, held, idle).catch((error: unknown) => error);
      expect(idleSent).toHaveLength(0);
      expect(waited).toBeInstanceOf(PartialSave);

      // Words elsewhere: only they go, with no copy of the block below the new paragraph.
      const { io, sent } = scripted([saved("r1")]);
      const after = await savePage(typedIn(withNew, typedAt, " c"), held, held, io).catch(
        (error: unknown) => error,
      );
      expect(sent).toHaveLength(1);
      expect(texts(sent[0])).toEqual(expected);
      const refusal = after instanceof PartialSave ? after.reason : null;
      expect(
        refusal instanceof PageRefusal && refusal.refused.map((r) => r.nodes[0]?.textContent),
      ).toEqual(["NEW above"]);
    }
  });

  describe("refused edits, held, never cost the file a block", () => {
    const startWords = ["One.", "Two.", "Three."];
    type Step = "above" | "below" | "edit";
    const marker: Record<Step, string> = { above: "NEW above", below: "NEW below", edit: "EDIT" };

    /** Finds the top-level block whose words start with `words`. */
    const indexOf = (doc: ProseMirrorNode, words: string) => {
      for (let index = 0; index < doc.childCount; index++) {
        if (doc.child(index).textContent.startsWith(words)) return index;
      }
      throw new Error(`No block "${words}"`);
    };

    /** `step` on the block saying `words`, as typing does it: Enter carries the block's key. */
    function made(doc: ProseMirrorNode, step: Step, words: string): ProseMirrorNode {
      const index = indexOf(doc, words);
      if (step === "edit") return typedIn(doc, index, ` ${marker.edit}`);
      let position = 0;
      for (let at = 0; at < index + (step === "below" ? 1 : 0); at++) {
        position += doc.child(at).nodeSize;
      }
      const paragraph = schema.nodes.paragraph!.create(
        doc.child(index).attrs,
        schema.text(marker[step]),
      );
      return new Transform(doc).insert(position, paragraph).doc;
    }

    /**
     * A stand-in for Core with top-level paragraphs only. It refuses every edit whose blocks say a
     * word in `refusing`, and then writes nothing.
     */
    function fakeCore() {
      let file = [...startWords];
      let revision = 0;
      const refusing = new Set<string>();
      const textOf = (paragraphs: string[]) => paragraphs.join("\n\n") + "\n";
      const io: PageSaveIo = {
        send: (_nestId, body) => {
          const refused = body.edits.flatMap((edit, index) =>
            [...refusing].some((word) => JSON.stringify(edit.blocks).includes(word))
              ? [{ edit: index, reason: "malformed" as const, message: "No." }]
              : [],
          );
          if (refused.length > 0) return Promise.resolve({ status: "refused", refused });
          const before = file;
          const blockText = (edited: EditBlock): string => {
            if (edited.kind === "keep") return before[Number(edited.key.slice(1))]!;
            if (edited.kind === "exact") return edited.text;
            const data = edited.data;
            if (data.type !== "paragraph") throw new Error(`Unexpected ${data.type}`);
            return data.inline.map((inline) => ("value" in inline ? inline.value : "")).join("");
          };
          const next = [...before];
          [...body.edits]
            .sort((left, right) => right.from - left.from)
            .forEach((edit) => {
              if (edit.parent !== null) throw new Error("Only top-level edits");
              next.splice(edit.from, edit.to - edit.from, ...edit.blocks.map(blockText));
            });
          const oldText = textOf(before);
          file = next;
          return Promise.resolve({
            ...saved(`r${++revision}`),
            change: { from: 0, to: oldText.length, text: textOf(next) },
          });
        },
        read: () => Promise.reject(new Error("No read")),
        toEditor: (document, within) => within.nodeFromJSON(pageDocumentToTiptap(document, links)),
      };
      return { io, refusing, file: () => file };
    }

    /** The editor and its start through saves, the editor's keys counted again after each. */
    function session(core: ReturnType<typeof fakeCore>) {
      const first = startFor(
        pageOf(
          startWords.map((words, index) => p(`b${index}`, words)),
          "r0",
          startWords.join("\n\n") + "\n",
        ),
      );
      let start = first;
      let editor = first.doc;
      return {
        get editor() {
          return editor;
        },
        change(next: (doc: ProseMirrorNode) => ProseMirrorNode) {
          editor = next(editor);
        },
        async save(options: { includeHeld?: boolean } = {}) {
          const before = start;
          const after: PageStart = await savePage(editor, start, start, core.io, options).then(
            (next) => next,
            (error: unknown) => {
              if (error instanceof PartialSave) return error.start;
              throw error;
            },
          );
          const transform = new Transform(editor);
          after.renames
            .filter((renamed) => renamed.from >= before.generation)
            .forEach((renamed) => relabel(transform, renamed, after.written, after.held));
          editor = transform.doc;
          start = after;
        },
      };
    }

    const steps: Step[] = ["above", "below", "edit"];
    const cases: { target: string; order: Step[][]; neighbor: string }[] = [];
    for (const target of startWords) {
      const plans: Step[][][] = steps.map((step) => [[step]]);
      for (const one of steps) {
        for (const two of steps) {
          if (one === two) continue;
          plans.push([[one], [two]]); // each refused in its own save, in this order
          if (one < two) plans.push([[one, two]]); // both made, then refused in one save
        }
      }
      for (const neighbor of startWords.filter((words) => words !== target)) {
        for (const order of plans) cases.push({ target, order, neighbor });
      }
    }

    it.each(
      cases.map((one) => [
        `${one.order.map((save) => save.join("+")).join(", then ")} on "${one.target}", then words in "${one.neighbor}"`,
        one,
      ]),
    )("%s", async (_name, { target, order, neighbor }) => {
      const core = fakeCore();
      const editing = session(core);
      for (const save of order) {
        for (const step of save) {
          editing.change((doc) => made(doc, step, target));
          core.refusing.add(marker[step]);
        }
        await editing.save();
        // A refused save writes nothing.
        expect(core.file()).toEqual(startWords);
      }

      // Words beside them save on their own; every start block stays, as it was.
      editing.change((doc) => typedIn(doc, indexOf(doc, neighbor), " c"));
      await editing.save();
      expect(core.file()).toEqual(
        startWords.map((words) => (words === neighbor ? `${words} c` : words)),
      );

      // Once Core takes them, Ctrl/⌘+S saves the Page as the editor shows it.
      core.refusing.clear();
      await editing.save({ includeHeld: true });
      expect(core.file()).toEqual(startChildBlocks(editing.editor).map((node) => node.textContent));
    });
  });

  it("doesn't let a refused block hold back what's typed beside it", async () => {
    const start = startFor(pageOf([p("b0", "one"), p("b1", "two"), p("b2", "three")]));
    // The middle block is refused.
    const first = typedIn(start.doc, 1, "!");
    const refusedOnce = await savePage(
      first,
      start,
      start,
      scripted([{ status: "refused", refused: [{ edit: 0, reason: "malformed", message: "No." }] }])
        .io,
    ).catch((error: unknown) => error);
    if (!(refusedOnce instanceof PartialSave)) throw new Error("Expected a partial save");
    const held = refusedOnce.start;
    // Typed next in the blocks right below and right above it: they touch it, but go on their own.
    const beside = typedIn(typedIn(first, 2, "?"), 0, "+");
    const { io, sent } = scripted([saved("r1")]);
    const after = await savePage(beside, held, held, io).catch((error: unknown) => error);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.edits.map((edit) => [edit.from, edit.to])).toEqual([
      [0, 1],
      [2, 3],
    ]);
    // The refused block is still not saved, and still marked as such.
    expect(after).toBeInstanceOf(PartialSave);
    const refusal = after instanceof PartialSave ? after.reason : null;
    expect(
      refusal instanceof PageRefusal && refusal.refused.map((r) => r.nodes[0]?.textContent),
    ).toEqual(["two!"]);
    // And it saves once it changes again.
    const changed = typedIn(beside, 1, "!");
    const nextStart = after instanceof PartialSave ? after.start : held;
    const { io: io2, sent: sent2 } = scripted([saved("r2")]);
    await savePage(changed, nextStart, nextStart, io2);
    expect(sent2[0]?.edits.map((edit) => [edit.from, edit.to])).toEqual([[1, 2]]);
  });

  it.each([
    ["the block below", 1],
    ["the block above", 0],
  ])(
    "holds a refused removal, so words typed next in %s save on their own",
    async (_name, typedAt) => {
      const start = startFor(pageOf([p("b0", "one"), p("b1", "two"), p("b2", "three")]));
      // The middle block is deleted, and Core refuses that.
      const first = deletedAt(start.doc, 1);
      const refusedOnce = await savePage(
        first,
        start,
        start,
        scripted([
          { status: "refused", refused: [{ edit: 0, reason: "malformed", message: "No." }] },
        ]).io,
      ).catch((error: unknown) => error);
      if (!(refusedOnce instanceof PartialSave)) throw new Error("Expected a partial save");
      const held = refusedOnce.start;
      expect(held.held.size).toBe(1);

      // Words typed next beside it go on their own; the removal waits.
      const beside = typedIn(first, typedAt, "?");
      const { io, sent } = scripted([saved("r1")]);
      const after = await savePage(beside, held, held, io).catch((error: unknown) => error);
      expect(sent).toHaveLength(1);
      const startIndex = typedAt === 0 ? 0 : 2;
      expect(sent[0]?.edits.map((edit) => [edit.from, edit.to])).toEqual([
        [startIndex, startIndex + 1],
      ]);
      expect(after).toBeInstanceOf(PartialSave);
    },
  );

  it("with every edit refused, sends nothing more and keeps the start", async () => {
    const start = startFor(pageOf([p("b0", "one")]));
    const { io, sent } = scripted([
      { status: "refused", refused: [{ edit: 0, reason: "changes-other-text", message: "No." }] },
    ]);
    const failed = await savePage(typedIn(start.doc, 0, "!"), start, start, io).catch(
      (error: unknown) => error,
    );
    expect(sent).toHaveLength(1);
    expect(failed).toBeInstanceOf(PartialSave);
    expect(failed instanceof PartialSave && failed.start).toBe(start);
  });

  it("sends saveAnyway when asked", async () => {
    const start = startFor(pageOf([p("b0", "one")]));
    const { io, sent } = scripted([saved("r1")]);
    await savePage(typedIn(start.doc, 0, "!"), start, start, io, { saveAnyway: true });
    expect(sent[0]?.saveAnyway).toBe(true);
  });

  it("a stretch Core reads differently comes from Core, and the keys after it count from it", async () => {
    // Deleting the paragraph between two lists leaves one list, as Core reads the file.
    const start = startFor(
      pageOf([ul("b0", "a"), p("b1", "between"), ul("b2", "b"), p("b3", "end")]),
    );
    const sentDoc = deletedAt(start.doc, 1);
    const joined = pageOf([ul("b0", "a", "b"), p("b1", "end")], "r1");
    const { io } = scripted([saved("r1", [{ parent: null, from: 0, to: 1, sent: 2 }])], [joined]);
    const next = await savePage(sentDoc, start, start, io);
    expect(shown(next.doc)).toEqual(["1~b0 ab", "1~b1 end"]);
    const items = startChildBlocks(next.doc.child(0)).map((item) => keyOf(item));
    expect(items).toEqual(["1~b0.0", "1~b0.1"]);
  });
});

// The next edit refers to the blocks the editor sent, even if the file now has more or fewer blocks.
describe("saving further edits after a merge", () => {
  const pageText = "one\n\ntwo\n\nthree\n";
  const read = () =>
    startFor(pageOf([p("b0", "one"), p("b1", "two"), p("b2", "three")], "r0", pageText));
  const ownText = "one\n\ntwo!\n\nthree\n";

  /** The merged file has revision `file`. The editor’s version is in `own`. */
  const merged = (
    file: string,
    fileText: string,
    own: { revision: string; text: string; start?: string } | null,
    start = pageText,
  ): Extract<PageSaveAnswer, { status: "saved" }> => ({
    ...saved(file),
    change: textChangeOf(start, fileText),
    report: { ...saved(file).report, fromOutside: true },
    ...(own === null
      ? {}
      : { own: { revision: own.revision, change: textChangeOf(start, own.text), retake: [] } }),
  });

  const retyped = (index: number, words: string) => ({
    parent: null,
    from: index,
    to: index + 1,
    blocks: [
      {
        kind: "new",
        data: { type: "paragraph", inline: [{ type: "text", value: words }] },
        continues: `b${index}`,
        children: [],
      },
    ],
  });

  it.each([
    ["a block came in above", "top\n\none\n\ntwo!\n\nthree\n"],
    ["the block above was removed", "two!\n\nthree\n"],
  ])(
    "keeps text typed during a save in the intended paragraph when %s",
    async (_case, fileText) => {
      const start = read();
      const sentDoc = typedIn(start.doc, 1, "!");
      // Typed in "three" while the save was on its way.
      const editor = typedIn(sentDoc, 2, "?");
      const next = await savePage(
        sentDoc,
        start,
        start,
        scripted([merged("f1", fileText, { revision: "own1", text: ownText })]).io,
      );
      expect(next.revision).toBe("own1");
      expect(next.text).toBe(ownText);
      expect(next.answer).toMatchObject({ revision: "f1", fromOutside: true });
      expect(shown(next.doc)).toEqual(["b0 one", "b1 two!", "b2 three"]);

      // Core can’t read this revision from disk. Include the text in the first request.
      const again = scripted([saved("f2")]);
      await savePage(editor, next, next, again.io);
      expect(again.sent).toHaveLength(1);
      expect(again.sent[0]).toMatchObject({
        revision: "own1",
        startText: ownText,
        startBom: false,
        edits: [retyped(2, "three?")],
      });
    },
  );

  it("bases each of three consecutive saves on the previous local edits", async () => {
    const start = read();
    const firstDoc = typedIn(start.doc, 1, "!");
    const first = await savePage(
      firstDoc,
      start,
      start,
      scripted([merged("f1", "top\n\n" + ownText, { revision: "own1", text: ownText })]).io,
    );
    const secondText = "one\n\ntwo!\n\nthree?\n";
    const secondDoc = typedIn(firstDoc, 2, "?");
    const second = scripted([
      merged("f2", "top\n\n" + secondText, { revision: "own2", text: secondText }, ownText),
    ]);
    const afterSecond = await savePage(secondDoc, first, first, second.io);
    expect(second.sent[0]).toMatchObject({ revision: "own1", edits: [retyped(2, "three?")] });
    expect(afterSecond.text).toBe(secondText);
    const third = scripted([saved("f3")]);
    await savePage(typedIn(secondDoc, 0, "+"), afterSecond, afterSecond, third.io);
    expect(third.sent[0]).toMatchObject({
      revision: "own2",
      startText: secondText,
      edits: [retyped(0, "one+")],
    });
  });

  it.each<[string, PageSaveAnswer]>([
    ["fails", { status: "not-permitted" }],
    ["gets another 409", { status: "changed-again" }],
  ])("retries with the same starting text when a save %s", async (_case, answer) => {
    const start = read();
    const sentDoc = typedIn(start.doc, 1, "!");
    const next = await savePage(
      sentDoc,
      start,
      start,
      scripted([merged("f1", "top\n\n" + ownText, { revision: "own1", text: ownText })]).io,
    );
    const editor = typedIn(sentDoc, 2, "?");
    const failing = scripted(
      answer.status === "changed-again" ? [answer, answer, answer] : [answer],
    );
    await expect(savePage(editor, next, next, failing.io)).rejects.toBeInstanceOf(PageSaveError);
    const again = scripted([saved("f2")]);
    await savePage(editor, next, next, again.io);
    for (const body of [...failing.sent, ...again.sent]) {
      expect(body).toMatchObject({ revision: "own1", edits: [retyped(2, "three?")] });
    }
  });

  it("applies Undo to the editor’s version after a merge", async () => {
    const start = read();
    let state = EditorState.create({ doc: start.doc, plugins: [history()] });
    state = state.apply(state.tr.insertText("!", start.doc.child(0).nodeSize + 4));
    const next = await savePage(
      state.doc,
      start,
      start,
      scripted([merged("f1", "top\n\n" + ownText, { revision: "own1", text: ownText })]).io,
    );
    undo(state, (transaction) => {
      state = state.apply(transaction);
    });
    const again = scripted([saved("f2")]);
    await savePage(state.doc, next, next, again.io);
    expect(again.sent[0]).toMatchObject({ revision: "own1", edits: [retyped(1, "two")] });
  });

  // Until the editor shows the saved Page, each save sends the previous pairs. Core returns their
  // new keys and counts the pairs it can't locate.
  describe("pairs kept by earlier saves of the chain", () => {
    const pair = { theirs: ["b1"], mine: ["b2"] };
    const rows: MergeReport["tableRows"] = [
      { table: "b3", rows: [{ kind: "kept-both", theirs: 1, mine: 2 }] },
    ];
    /** A merging save's answer with `report` added. */
    const keeping = (
      file: string,
      own: { revision: string; text: string },
      report: Partial<MergeReport>,
      start = pageText,
    ): PageSaveAnswer => {
      const answer = merged(file, "top\n\n" + own.text, own, start);
      return { ...answer, report: { ...answer.report, ...report } };
    };
    /** The first save of a chain, which kept `report`'s pairs. */
    const firstSave = async (report: Partial<MergeReport>) => {
      const start = read();
      const doc = typedIn(start.doc, 1, "!");
      const first = await savePage(
        doc,
        start,
        start,
        scripted([keeping("f1", { revision: "own1", text: ownText }, report)]).io,
      );
      return { doc, first };
    };

    // The message includes pairs Core couldn't mark in this save as well as any from earlier
    // saves.
    it("pairs Core couldn't name in this save are counted for the message", async () => {
      const { first } = await firstSave({ keptBoth: [pair], keptBothUnmarked: 2 });
      expect(first.answer).toMatchObject({ keptBoth: [pair], keptBeforeUnplaced: 2 });
    });

    it("the second save carries the first's pairs and keeps what Core answers for them", async () => {
      const { doc, first } = await firstSave({ keptBoth: [pair], tableRows: rows });
      const secondText = "one\n\ntwo!\n\nthree?\n";
      const second = scripted([
        keeping(
          "f2",
          { revision: "own2", text: secondText },
          { keptBoth: [{ theirs: ["b2"], mine: ["b3"] }], keptBeforeUnplaced: 0 },
          ownText,
        ),
      ]);
      const next = await savePage(typedIn(doc, 2, "?"), first, first, second.io);
      expect(second.sent[0]?.keptBefore).toEqual({
        revision: "f1",
        keptBoth: [pair],
        tableRows: rows,
      });
      expect(next.answer).toMatchObject({
        revision: "f2",
        keptBoth: [{ theirs: ["b2"], mine: ["b3"] }],
        keptBeforeUnplaced: 0,
      });
    });

    it("three saves: the third carries what Core answered the second, and the count adds up", async () => {
      const { doc, first } = await firstSave({ keptBoth: [pair, pair] });
      const secondText = "one\n\ntwo!\n\nthree?\n";
      const secondDoc = typedIn(doc, 2, "?");
      const afterSecond = await savePage(
        secondDoc,
        first,
        first,
        scripted([
          keeping(
            "f2",
            { revision: "own2", text: secondText },
            { keptBoth: [{ theirs: ["b2"], mine: ["b3"] }], keptBeforeUnplaced: 1 },
            ownText,
          ),
        ]).io,
      );
      expect(afterSecond.answer?.keptBeforeUnplaced).toBe(1);
      const third = scripted([
        { ...saved("f3"), report: { ...saved("f3").report, keptBeforeUnplaced: 0 } },
      ]);
      const afterThird = await savePage(
        typedIn(secondDoc, 0, "+"),
        afterSecond,
        afterSecond,
        third.io,
      );
      expect(third.sent[0]?.keptBefore).toEqual({
        revision: "f2",
        keptBoth: [{ theirs: ["b2"], mine: ["b3"] }],
        tableRows: [],
      });
      expect(afterThird.answer?.keptBeforeUnplaced).toBe(1);
    });

    it("a start as read, whose pairs were shown and maybe resolved, carries none", async () => {
      const start = read();
      const again = scripted([saved("f2")]);
      await savePage(typedIn(start.doc, 2, "?"), start, start, again.io);
      expect(again.sent[0]).not.toHaveProperty("keptBefore");
    });

    it("a failed save leaves them with the start: the save sent again carries them again", async () => {
      const { doc, first } = await firstSave({ keptBoth: [pair] });
      const editor = typedIn(doc, 2, "?");
      const failing = scripted([{ status: "not-permitted" }]);
      await expect(savePage(editor, first, first, failing.io)).rejects.toBeInstanceOf(
        PageSaveError,
      );
      expect(first.answer?.keptBoth).toEqual([pair]);
      // Sent again after an answer that was lost: Core counts them, as its file changed meanwhile.
      const again = scripted([
        { ...saved("f2"), report: { ...saved("f2").report, keptBeforeUnplaced: 1 } },
      ]);
      const next = await savePage(editor, first, first, again.io);
      for (const body of [...failing.sent, ...again.sent]) {
        expect(body.keptBefore).toEqual({ revision: "f1", keptBoth: [pair], tableRows: [] });
      }
      expect(next.answer?.keptBeforeUnplaced).toBe(1);
    });

    it("a Core that doesn't answer the count carried none: every pair sent counts", async () => {
      const { doc, first } = await firstSave({ keptBoth: [pair], tableRows: rows });
      const next = await savePage(typedIn(doc, 2, "?"), first, first, scripted([saved("f2")]).io);
      expect(next.answer).toMatchObject({ keptBoth: [], keptBeforeUnplaced: 2 });
    });

    it("sends no more than the API takes, and counts the pairs left out", async () => {
      const tooLong = { theirs: Array.from({ length: 101 }, (_, at) => `b${at}`), mine: ["b0"] };
      const { doc, first } = await firstSave({
        keptBoth: [tooLong, ...Array.from({ length: 120 }, () => pair)],
      });
      const second = scripted([
        { ...saved("f2"), report: { ...saved("f2").report, keptBeforeUnplaced: 0 } },
      ]);
      const next = await savePage(typedIn(doc, 2, "?"), first, first, second.io);
      expect(second.sent[0]?.keptBefore?.keptBoth).toHaveLength(100);
      expect(second.sent[0]?.keptBefore?.keptBoth).not.toContainEqual(tooLong);
      expect(next.answer?.keptBeforeUnplaced).toBe(21);
    });
  });

  it("uses the merged file when an older server omits own", async () => {
    const start = read();
    const fileText = "top\n\n" + ownText;
    const next = await savePage(
      typedIn(start.doc, 1, "!"),
      start,
      start,
      scripted([merged("f1", fileText, null)]).io,
    );
    expect(next.revision).toBe("f1");
    expect(next.text).toBe(fileText);
    // The file already has this revision, so Core can read the starting text from disk.
    const again = scripted([saved("f2")]);
    await savePage(typedIn(next.doc, 2, "?"), next, next, again.io);
    expect(again.sent[0]?.startText).toBeUndefined();
  });

  it("uses the returned document for replacement blocks without reading the file", async () => {
    const start = read();
    const sentDoc = typedIn(start.doc, 1, "!");
    const answer = merged("f1", "top\n\n" + ownText, { revision: "own1", text: ownText });
    const ownDocument = pageOf(
      [p("b0", "one"), p("b1", "two"), p("b2", "!"), p("b3", "three")],
      "own1",
      ownText,
    );
    const { io } = scripted([
      {
        ...answer,
        own: {
          ...answer.own!,
          retake: [{ parent: null, from: 1, to: 3, sent: 1 }],
          document: ownDocument,
        },
      },
    ]);
    const next = await savePage(sentDoc, start, start, io);
    expect(shown(next.doc)).toEqual(["1~b0 one", "1~b1 two", "1~b2 !", "1~b3 three"]);
    expect(next.revision).toBe("own1");
  });

  it("falls back to the merged file when replacement blocks need a missing document", async () => {
    const start = read();
    const fileText = "top\n\n" + ownText;
    const answer = merged("f1", fileText, { revision: "own1", text: ownText });
    const fileDocument = pageOf(
      [p("b0", "top"), p("b1", "one"), p("b2", "two!"), p("b3", "three")],
      "f1",
      fileText,
    );
    const { io } = scripted(
      [{ ...answer, own: { ...answer.own!, retake: [{ parent: null, from: 1, to: 2, sent: 1 }] } }],
      [fileDocument],
    );
    const next = await savePage(typedIn(start.doc, 1, "!"), start, start, io);
    expect(next.revision).toBe("f1");
    expect(next.text).toBe(fileText);
  });

  it("sends only the cell edited while the first save was pending", async () => {
    const document = tablePage();
    const start = startFor(document);
    const sentDoc = typedInText(start.doc, "21", "0");
    const editor = typedInText(sentDoc, "31", "5");
    const ownTable = document.text.replace("| 21 |", "| 210 |");
    const next = await savePage(
      sentDoc,
      start,
      start,
      scripted([
        merged("f1", "new\n\n" + ownTable, { revision: "own1", text: ownTable }, document.text),
      ]).io,
    );
    const again = scripted([saved("f2")]);
    await savePage(editor, next, next, again.io);
    expect(again.sent[0]).toMatchObject({
      revision: "own1",
      edits: [{ parent: null, from: 1, to: 2, blocks: [{ kind: "new", continues: "b1" }] }],
    });
    // The first save already included "210". Only the later cell edit is new.
    expect(JSON.stringify(again.sent[0]?.edits)).toContain('"315"');
    expect(JSON.stringify(again.sent[0]?.edits)).not.toContain("210");
  });
});

/** `doc` with `add` put after the first text that says `words`. */
function typedInText(doc: ProseMirrorNode, words: string, add: string): ProseMirrorNode {
  let at: number | null = null;
  doc.descendants((node, position) => {
    if (at === null && node.isText && node.text === words) at = position + words.length;
    return at === null;
  });
  if (at === null) throw new Error(`No "${words}"`);
  return new Transform(doc).insert(at, schema.text(add)).doc;
}

/** The one stretch of `before` that `after` replaces, as Core answers it. */
function textChangeOf(before: string, after: string) {
  let start = 0;
  while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < Math.min(before.length, after.length) - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  return { from: start, to: before.length - end, text: after.slice(start, after.length - end) };
}
