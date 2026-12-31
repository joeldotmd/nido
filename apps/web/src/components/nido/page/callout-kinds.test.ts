import type { BlockData, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { redo, undo } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  addCallout,
  CALLOUT_KINDS,
  changeCalloutKind,
  turnIntoBlocks,
  turnIntoCallout,
  turnIntoQuote,
} from "./callout-kinds";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageEditsSince } from "./page-edits";
import { startOf } from "./page-save";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
function block(key: string, data: BlockData, children: PageBlock[] = []): PageBlock {
  return {
    key,
    id: null,
    range: noRange,
    byteRange: noRange,
    contentRange: noRange,
    data,
    children,
  };
}
const p = (key: string, words: string) => block(key, { type: "paragraph", inline: [text(words)] });

/** A paragraph, then a callout of `kind` titled `title` with two paragraphs. */
function calloutPage(kind = "note", title = "Before you go"): PageDocument {
  return {
    schema: "nido.page-document.v1",
    pageId: "id",
    revision: "r",
    text: "",
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks: [
      p("b0", "Packing."),
      block("b1", { type: "callout", kind, title: title === "" ? [] : [text(title)] }, [
        p("b1.0", "Check the poles."),
        p("b1.1", "Pack the stakes."),
      ]),
    ],
  };
}

const CALLOUT_ID = "01900000-0000-7000-8000-000000000abc";

/** `document` with its callout's ID line. */
function withId(document: PageDocument): PageDocument {
  return {
    ...document,
    blocks: document.blocks.map((found) =>
      found.data.type === "callout" ? { ...found, id: CALLOUT_ID } : found,
    ),
  };
}

/**
 * The save of a callout turned into its blocks: a paragraph of `first` in the callout's place, so
 * its ID line stays, then the body blocks `kept`.
 */
function sentInPlace(first: string, kept: string[]) {
  return [
    {
      parent: null,
      from: 1,
      to: 2,
      blocks: [
        {
          kind: "new",
          data: { type: "paragraph", inline: [{ type: "text", value: first }] },
          continues: "b1",
          children: [],
        },
        ...kept.map((key) => ({ kind: "keep", key })),
      ],
    },
  ];
}

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(document = calloutPage()) {
  editor = new Editor({
    extensions: [...pageExtensions(), PageTyping],
    content: pageDocumentToTiptap(document, links),
  });
  return editor;
}

const calloutAt = (shown: Editor) => shown.state.doc.child(0).nodeSize;

describe("a callout's kinds", () => {
  it("are the five a callout is written with, by name", () => {
    expect(CALLOUT_KINDS.map(({ kind, label }) => [kind, label])).toEqual([
      ["note", "Note"],
      ["tip", "Tip"],
      ["important", "Important"],
      ["warning", "Warning"],
      ["caution", "Caution"],
    ]);
  });

  it.each(CALLOUT_KINDS.map(({ kind }) => kind))(
    "changing a note to %s changes the kind alone, and the save sends it with the body kept",
    (kind) => {
      const shown = editing();
      const start = shown.state.doc;
      shown.view.dispatch(changeCalloutKind(shown.state, calloutAt(shown), kind));
      const callout = shown.state.doc.child(1);
      expect(callout.attrs.kind).toBe(kind);
      expect(callout.textContent).toBe(start.child(1).textContent);
      const edits = pageEditsSince(start, shown.state.doc);
      if (kind === "note") expect(edits).toEqual([]);
      else {
        expect(edits).toEqual([
          {
            parent: null,
            from: 1,
            to: 2,
            blocks: [
              {
                kind: "new",
                data: {
                  type: "callout",
                  kind,
                  title: [{ type: "text", value: "Before you go" }],
                },
                continues: "b1",
                children: [
                  { kind: "keep", key: "b1.0" },
                  { kind: "keep", key: "b1.1" },
                ],
              },
            ],
          },
        ]);
      }
    },
  );

  it("a kind Nido doesn't offer keeps its name until it's changed, and undo brings it back", () => {
    const shown = editing(calloutPage("danger"));
    expect(shown.view.dom.querySelector(".nido-callout-kind")?.textContent).toBe("Danger");
    shown.view.dispatch(changeCalloutKind(shown.state, calloutAt(shown), "caution"));
    expect(shown.view.dom.querySelector(".nido-callout-kind")?.textContent).toBe("Caution");
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.child(1).attrs.kind).toBe("danger");
  });
});

describe("turning a callout into a quote", () => {
  it("keeps its title as the quote's first line and its body after it, in one undo step", () => {
    const shown = editing();
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoQuote(shown.state, calloutAt(shown)));
    const quote = shown.state.doc.child(1);
    expect(quote.type.name).toBe("blockquote");
    const lines: string[] = [];
    quote.forEach((child) => lines.push(`${child.type.name}: ${child.textContent}`));
    expect(lines).toEqual([
      "paragraph: Before you go",
      "paragraph: Check the poles.",
      "paragraph: Pack the stakes.",
    ]);
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("with no title, the quote is the body alone; the save sends a quote with the body kept", () => {
    const shown = editing(calloutPage("tip", ""));
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoQuote(shown.state, calloutAt(shown)));
    expect(shown.state.doc.child(1).textContent).toBe("Check the poles.Pack the stakes.");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "quote" },
            continues: "b1",
            children: [
              { kind: "keep", key: "b1.0" },
              { kind: "keep", key: "b1.1" },
            ],
          },
        ],
      },
    ]);
  });
});

describe("the first body paragraph after converting a callout", () => {
  /** Return the edits for both body paragraphs after conversion. The first contains `words`. */
  function sent(words: string, title: string, change: typeof turnIntoQuote) {
    const page = calloutPage("note", title);
    page.text = words;
    page.blocks[1]!.children[0] = {
      ...p("b1.0", words),
      range: { start: 0, end: words.length },
    };
    const shown = editing(page);
    const start = shown.state.doc;
    const { written } = startOf(page, start, { nestId: "nest", path: "notes.md", id: "page" });
    shown.view.dispatch(change(shown.state, calloutAt(shown)));
    const [edit] = pageEditsSince(start, shown.state.doc, (node) => written.get(node));
    const made = edit!.blocks.flatMap((each) =>
      each.kind === "new" && each.data.type === "quote" ? each.children : [each],
    );
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(start)).toBe(true);
    shown.destroy();
    return made.slice(title === "" ? 0 : 1);
  }
  const kept = { kind: "keep", key: "b1.0" };
  const last = { kind: "keep", key: "b1.1" };
  const written = (value: string) => ({
    kind: "new",
    data: { type: "paragraph", inline: [{ type: "text", value }] },
    continues: null,
    children: [],
  });

  it.each(["3. Boxes", "12) Boxes", "1.", "+", "[Boxes]: here"])(
    "rewrites “%s” so it stays a paragraph",
    (words) => {
      expect(sent(words, "Title", turnIntoQuote)).toEqual([written(words), last]);
      expect(sent(words, "Title", turnIntoBlocks)).toEqual([written(words), last]);
      expect(sent(words, "", turnIntoQuote)).toEqual([written(words), last]);
      // Without a title, the paragraph takes the callout's place.
      const inPlace = { ...written(words), continues: "b1" };
      expect(sent(words, "", turnIntoBlocks)).toEqual([inPlace, last]);
    },
  );

  it.each(["Boxes", "3.5 meters", "-5 degrees", "2027 plans"])(
    "keeps the original block key for “%s”",
    (words) => {
      expect(sent(words, "Title", turnIntoQuote)).toEqual([kept, last]);
      expect(sent(words, "Title", turnIntoBlocks)).toEqual([kept, last]);
    },
  );
});

/** The Page's blocks, by type, with their text; a callout as its kind, title and body. */
function blocks(shown: Editor): string[] {
  const found: string[] = [];
  shown.state.doc.forEach((node) => {
    if (node.type.name !== "callout") found.push(`${node.type.name}:${node.textContent}`);
    else {
      const parts: string[] = [];
      node.forEach((child) => parts.push(`${child.type.name}:${child.textContent}`));
      found.push(`callout ${String(node.attrs.kind)} [${parts.join(", ")}]`);
    }
  });
  return found;
}

/** Puts the cursor in a new empty paragraph after the Page's first block. */
function emptyLineAfterFirst(shown: Editor) {
  const place = shown.state.doc.child(0).nodeSize;
  const transaction = shown.state.tr.insert(place, shown.schema.nodes.paragraph!.create());
  transaction.setSelection(TextSelection.create(transaction.doc, place + 1));
  shown.view.dispatch(transaction);
}

/** The block the cursor is in, by type, and its parent's. */
function cursorIn(shown: Editor) {
  const { $from } = shown.state.selection;
  return {
    block: $from.parent.type.name,
    in: $from.node(-1).type.name,
    offset: $from.parentOffset,
  };
}

describe("adding a callout", () => {
  it("puts a note in place of the empty block, with an empty title and an empty body line, the cursor in the body", () => {
    const shown = editing();
    emptyLineAfterFirst(shown);
    expect(addCallout(shown, "note")).toBe(true);
    expect(blocks(shown).slice(0, 2)).toEqual([
      "paragraph:Packing.",
      "callout note [calloutTitle:, paragraph:]",
    ]);
    expect(cursorIn(shown)).toEqual({ block: "paragraph", in: "callout", offset: 0 });
  });

  it.each(CALLOUT_KINDS.map(({ kind }) => kind))("adds a %s", (kind) => {
    const shown = editing();
    emptyLineAfterFirst(shown);
    addCallout(shown, kind);
    expect(shown.state.doc.child(1).attrs.kind).toBe(kind);
  });

  it("is sent as a new callout once its body is typed in", () => {
    const shown = editing();
    const start = shown.state.doc;
    emptyLineAfterFirst(shown);
    addCallout(shown, "warning");
    shown.commands.insertContent("Bring water.");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 1,
        blocks: [
          {
            kind: "new",
            data: { type: "callout", kind: "warning", title: [] },
            continues: null,
            children: [
              {
                kind: "new",
                data: { type: "paragraph", inline: [{ type: "text", value: "Bring water." }] },
                continues: null,
                children: [],
              },
            ],
          },
        ],
      },
    ]);
  });

  it("one undo takes it away and gives back the empty block; redo brings it back", () => {
    const shown = editing();
    emptyLineAfterFirst(shown);
    const before = shown.state.doc;
    addCallout(shown, "tip");
    const added = shown.state.doc;
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(shown.state.doc.eq(before)).toBe(true);
    expect(redo(shown.state, shown.view.dispatch)).toBe(true);
    expect(shown.state.doc.eq(added)).toBe(true);
  });

  it("is an undo step of its own, apart from the words typed in it", () => {
    const shown = editing();
    emptyLineAfterFirst(shown);
    addCallout(shown, "note");
    const added = shown.state.doc;
    shown.commands.insertContent("Bring water.");
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(shown.state.doc.eq(added)).toBe(true);
  });
});

describe("turning a callout back into its blocks", () => {
  it("makes its title the first paragraph, its body after it, the cursor at the start", () => {
    const shown = editing();
    shown.view.dispatch(turnIntoBlocks(shown.state, calloutAt(shown)));
    expect(blocks(shown)).toEqual([
      "paragraph:Packing.",
      "paragraph:Before you go",
      "paragraph:Check the poles.",
      "paragraph:Pack the stakes.",
    ]);
    expect(cursorIn(shown)).toEqual({ block: "paragraph", in: "doc", offset: 0 });
    expect(shown.state.selection.$from.index(0)).toBe(1);
  });

  it("with an empty title, the body alone; the save sends its first block in the callout's place", () => {
    const shown = editing(calloutPage("tip", ""));
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoBlocks(shown.state, calloutAt(shown)));
    expect(blocks(shown)).toEqual([
      "paragraph:Packing.",
      "paragraph:Check the poles.",
      "paragraph:Pack the stakes.",
    ]);
    expect(shown.state.selection.$from.index(0)).toBe(1);
    expect(pageEditsSince(start, shown.state.doc)).toEqual(
      sentInPlace("Check the poles.", ["b1.1"]),
    );
  });

  it("gives the title's paragraph the callout's key and ID, so the save keeps the callout's ID line", () => {
    const shown = editing(withId(calloutPage("tip")));
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoBlocks(shown.state, calloutAt(shown)));
    const first = shown.state.doc.child(1);
    expect([first.textContent, first.attrs.key, first.attrs.blockId]).toEqual([
      "Before you go",
      "b1",
      CALLOUT_ID,
    ]);
    expect(pageEditsSince(start, shown.state.doc)).toEqual(
      sentInPlace("Before you go", ["b1.0", "b1.1"]),
    );
  });

  it("with an empty title, gives the callout's key and ID to the first block of its body", () => {
    const shown = editing(withId(calloutPage("tip", "")));
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoBlocks(shown.state, calloutAt(shown)));
    const first = shown.state.doc.child(1);
    expect([first.textContent, first.attrs.key, first.attrs.blockId]).toEqual([
      "Check the poles.",
      "b1",
      CALLOUT_ID,
    ]);
    expect(pageEditsSince(start, shown.state.doc)).toEqual(
      sentInPlace("Check the poles.", ["b1.1"]),
    );
  });

  it("with an empty title and a table first, the table keeps its own key, as a save can't send a table in the callout's place", () => {
    const table = block("b1.0", {
      type: "table",
      align: [null],
      editable: true,
      rows: [[[text("A")]], [[text("1")]]],
    });
    const page = withId(calloutPage("note", ""));
    const document = {
      ...page,
      blocks: page.blocks.map((found) =>
        found.data.type === "callout" ? { ...found, children: [table, p("b1.1", "Done.")] } : found,
      ),
    };
    const shown = editing(document);
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoBlocks(shown.state, calloutAt(shown)));
    const first = shown.state.doc.child(1);
    expect([first.type.name, first.attrs.key]).toEqual(["table", "b1.0"]);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          { kind: "keep", key: "b1.0" },
          { kind: "keep", key: "b1.1" },
        ],
      },
    ]);
  });

  it("with an empty title and a first block with an ID of its own, the block keeps its key and ID", () => {
    const ownId = "01900000-0000-7000-8000-000000000def";
    const page = withId(calloutPage("note", ""));
    const document = {
      ...page,
      blocks: page.blocks.map((found) =>
        found.data.type === "callout"
          ? {
              ...found,
              children: [{ ...p("b1.0", "Check the poles."), id: ownId }, p("b1.1", "Done.")],
            }
          : found,
      ),
    };
    const shown = editing(document);
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoBlocks(shown.state, calloutAt(shown)));
    const first = shown.state.doc.child(1);
    expect([first.textContent, first.attrs.key, first.attrs.blockId]).toEqual([
      "Check the poles.",
      "b1.0",
      ownId,
    ]);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          { kind: "keep", key: "b1.0" },
          { kind: "keep", key: "b1.1" },
        ],
      },
    ]);
  });

  it("a callout with an empty title and an empty line becomes one empty paragraph", () => {
    const shown = editing();
    emptyLineAfterFirst(shown);
    addCallout(shown, "note");
    shown.view.dispatch(turnIntoBlocks(shown.state, calloutAt(shown)));
    expect(blocks(shown).slice(0, 2)).toEqual(["paragraph:Packing.", "paragraph:"]);
    expect(cursorIn(shown)).toEqual({ block: "paragraph", in: "doc", offset: 0 });
  });

  it("is one undo step, which puts the callout back", () => {
    const shown = editing();
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoBlocks(shown.state, calloutAt(shown)));
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(shown.state.doc.eq(start)).toBe(true);
  });
});

describe("turning a block into a callout", () => {
  const ID = "01900000-0000-7000-8000-000000000def";
  const quote = block("b1", { type: "quote" }, [
    p("b1.0", "Bring cash for the tram."),
    p("b1.1", "Tickets sell out by noon."),
  ]);
  const pageOf = (blocks: PageBlock[]): PageDocument => ({ ...calloutPage(), blocks });
  const cursorAt = (shown: Editor, words: string, offset: number) => {
    let at = 0;
    shown.state.doc.descendants((node, position) => {
      if (node.isTextblock && node.textContent === words) at = position + 1 + offset;
      return true;
    });
    shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, at)));
  };

  it("makes a paragraph a note with its text as the body, the cursor where it was", () => {
    const shown = editing(pageOf([{ ...p("b0", "Leave by eight."), id: ID }]));
    cursorAt(shown, "Leave by eight.", 6);
    shown.view.dispatch(turnIntoCallout(shown.state));
    expect(blocks(shown)).toEqual(["callout note [calloutTitle:, paragraph:Leave by eight.]"]);
    expect(cursorIn(shown)).toEqual({ block: "paragraph", in: "callout", offset: 6 });
    const made = shown.state.doc.child(0);
    expect([made.attrs.key, made.attrs.blockId]).toEqual(["b0", ID]);
  });

  it("makes a quote a note with its lines as the body, each keeping its key", () => {
    const shown = editing(pageOf([p("b0", "Packing."), quote]));
    const start = shown.state.doc;
    cursorAt(shown, "Tickets sell out by noon.", 3);
    shown.view.dispatch(turnIntoCallout(shown.state));
    expect(blocks(shown)).toEqual([
      "paragraph:Packing.",
      "callout note [calloutTitle:, paragraph:Bring cash for the tram., paragraph:Tickets sell out by noon.]",
    ]);
    expect(cursorIn(shown)).toEqual({ block: "paragraph", in: "callout", offset: 3 });
    expect(shown.state.selection.$from.parent.textContent).toBe("Tickets sell out by noon.");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "callout", kind: "note", title: [] },
            continues: "b1",
            children: [
              { kind: "keep", key: "b1.0" },
              { kind: "keep", key: "b1.1" },
            ],
          },
        ],
      },
    ]);
  });

  it("makes a heading a note with its words as the title, the cursor where it was", () => {
    const heading = block("b1", {
      type: "heading",
      depth: 2,
      anchor: "before-you-go",
      inline: [text("Before you go")],
    });
    const shown = editing(pageOf([p("b0", "Packing."), { ...heading, id: ID }]));
    const start = shown.state.doc;
    cursorAt(shown, "Before you go", 7);
    shown.view.dispatch(turnIntoCallout(shown.state));
    expect(blocks(shown)).toEqual([
      "paragraph:Packing.",
      "callout note [calloutTitle:Before you go]",
    ]);
    expect(cursorIn(shown)).toEqual({ block: "calloutTitle", in: "callout", offset: 7 });
    const made = shown.state.doc.child(1);
    expect([made.attrs.key, made.attrs.blockId]).toEqual(["b1", ID]);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: {
              type: "callout",
              kind: "note",
              title: [{ type: "text", value: "Before you go" }],
            },
            continues: "b1",
            children: [],
          },
        ],
      },
    ]);
  });

  it("moves the whole list of a list item into a note, still a list, the cursor where it was", () => {
    const item = (key: string, words: string, children: PageBlock[] = []) =>
      block(key, { type: "list-item", checked: null, inline: [text(words)] }, children);
    const list = block("b1", { type: "list", ordered: false, start: null, marker: "-" }, [
      item("b1.0", "Cash"),
      item("b1.1", "Tickets", [
        block("b1.1.0", { type: "list", ordered: false, start: null, marker: "-" }, [
          item("b1.1.0.0", "Two adults"),
        ]),
      ]),
    ]);
    const shown = editing(pageOf([p("b0", "Packing."), { ...list, id: ID }]));
    const start = shown.state.doc;
    cursorAt(shown, "Two adults", 4);
    shown.view.dispatch(turnIntoCallout(shown.state));
    expect(blocks(shown)).toEqual([
      "paragraph:Packing.",
      "callout note [calloutTitle:, bulletList:CashTicketsTwo adults]",
    ]);
    expect(cursorIn(shown)).toEqual({ block: "paragraph", in: "listItem", offset: 4 });
    expect(shown.state.selection.$from.parent.textContent).toBe("Two adults");
    const made = shown.state.doc.child(1);
    expect([made.attrs.key, made.attrs.blockId]).toEqual(["b1", ID]);
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "callout", kind: "note", title: [] },
            continues: "b1",
            children: [
              {
                kind: "new",
                data: { type: "list", ordered: false, start: null },
                continues: null,
                children: [
                  { kind: "keep", key: "b1.0" },
                  { kind: "keep", key: "b1.1" },
                ],
              },
            ],
          },
        ],
      },
    ]);
  });

  it("is one undo step of its own", () => {
    const shown = editing(pageOf([p("b0", "Leave by eight.")]));
    cursorAt(shown, "Leave by eight.", 0);
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoCallout(shown.state));
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(shown.state.doc.eq(start)).toBe(true);
  });
});
