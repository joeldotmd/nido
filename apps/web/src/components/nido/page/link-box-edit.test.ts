import type { LinkTarget, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { applyLinkBox, linkBoxAt, pageLinkAt, type PageLinkWrite } from "./link-box-edit";
import { LinkTint, tintedLink, tintLink } from "./link-tint";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { editInline } from "./tiptap-to-page-blocks";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const range = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range });
const code = (value: string): PageInline => ({ type: "code", value, range });
const linkTo = (link: LinkTarget, words: string, href: string, rawTitle: string | null = null) =>
  ({
    type: "link",
    href,
    title: rawTitle?.startsWith("nido:") ? null : rawTitle,
    rawTitle,
    range,
    link,
    children: [text(words)],
  }) satisfies PageInline;
const block = (key: string, data: PageBlock["data"]): PageBlock => ({
  key,
  id: null,
  range,
  byteRange: range,
  contentRange: range,
  data,
  children: [],
});
const web = (href: string): LinkTarget => ({ kind: "external", href });
const packing: LinkTarget = {
  kind: "item",
  nestId: "n",
  path: "trips/packing.md",
  id: "p1",
  fragment: null,
};

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function editorWith(inline: PageInline[]): Editor {
  const blocks = [
    block("p", { type: "paragraph", inline }),
    block("c", { type: "code", lang: null, text: "let a = 1;" }),
    {
      ...block("callout", { type: "callout", kind: "note", title: [text("Callout title")] }),
      children: [block("cp", { type: "paragraph", inline: [text("Callout body")] })],
    },
    block("t", {
      type: "table",
      align: [null],
      rows: [[[text("Header cell")]], [[text("Body cell")]]],
      editable: true,
    }),
    block("locked", {
      type: "table",
      align: [null],
      rows: [[[text("Locked header")]], [[text("Locked cell")]]],
      editable: false,
    }),
    {
      ...block("named", { type: "colon-fence", name: "details", argument: null }),
      children: [block("np", { type: "paragraph", inline: [text("Named body")] })],
    },
  ];
  const doc: PageDocument = {
    schema: "nido.page-document.v1",
    pageId: "id",
    revision: "r",
    text: "",
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks,
  };
  editor = new Editor({
    extensions: [...pageExtensions(), PageTyping, LinkTint],
    content: pageDocumentToTiptap(doc, links),
  });
  return editor;
}

/** Where `words` start in the first paragraph, and where they end. */
function find(target: Editor, words: string) {
  const at = target.state.doc.firstChild?.textContent.indexOf(words) ?? -1;
  if (at < 0) throw new Error(`no "${words}"`);
  return { from: at + 1, to: at + 1 + words.length };
}

/** Where `words` start anywhere in the Page. */
function findAnywhere(target: Editor, words: string): number {
  let found = -1;
  target.state.doc.descendants((node, position) => {
    const index = node.isText ? (node.text ?? "").indexOf(words) : -1;
    if (found < 0 && index >= 0) found = position + index;
    return found < 0;
  });
  if (found < 0) throw new Error(`no "${words}"`);
  return found;
}

function select(target: Editor, from: number, to = from) {
  target.view.dispatch(
    target.state.tr.setSelection(TextSelection.create(target.state.doc, from, to)),
  );
}

/** The first paragraph as a save sends it. */
function sent(target: Editor) {
  const paragraph = target.state.doc.firstChild;
  if (!paragraph) throw new Error("no paragraph");
  return editInline(paragraph);
}

describe("linkBoxAt", () => {
  it("links the selected text, with no text field", () => {
    const page = editorWith([text("book the tram tickets.")]);
    const { from, to } = find(page, "tram tickets");
    select(page, from, to);
    expect(linkBoxAt(page.state)).toEqual({ range: { from, to }, link: null, withText: false });
  });

  it("asks for the text too with nothing selected", () => {
    const page = editorWith([text("book the tickets.")]);
    select(page, 3);
    expect(linkBoxAt(page.state)).toEqual({
      range: { from: 3, to: 3 },
      link: null,
      withText: true,
    });
  });

  it("edits the link the cursor is in, or the selection lies in", () => {
    const page = editorWith([
      text("book the "),
      linkTo(web("https://example.com/t"), "tram tickets", "https://example.com/t"),
      text("."),
    ]);
    const { from, to } = find(page, "tram tickets");
    const link = { from, to, wiki: false };
    select(page, from + 2);
    expect(linkBoxAt(page.state)).toEqual({ range: { from, to }, link, withText: false });
    select(page, from + 1, from + 4);
    expect(linkBoxAt(page.state)).toEqual({ range: { from, to }, link, withText: false });
  });

  it("edits a wiki link that's selected", () => {
    const page = editorWith([
      text("The "),
      { type: "wiki-link", target: "packing", label: null, link: packing, range },
      text(" list."),
    ]);
    const at = 5;
    page.view.dispatch(page.state.tr.setSelection(NodeSelection.create(page.state.doc, at)));
    const node = page.state.doc.nodeAt(at);
    expect(node?.type.name).toBe("nidoWikiLink");
    expect(linkBoxAt(page.state)).toEqual({
      range: { from: at, to: at + 1 },
      link: { from: at, to: at + 1, wiki: true },
      withText: false,
    });
  });

  it("doesn't open where the Page can't write a link: a table Core can't save", () => {
    const page = editorWith([text("book the tickets.")]);
    for (const words of ["Locked cell"]) {
      const at = findAnywhere(page, words);
      select(page, at + 2);
      expect(linkBoxAt(page.state)).toBeNull();
      select(page, at, at + 4);
      expect(linkBoxAt(page.state)).toBeNull();
    }
    // A callout's title and body, a named block's body and a cell of a table Core can save take one.
    for (const words of ["Callout title", "Callout body", "Named body", "Body cell"]) {
      select(page, findAnywhere(page, words) + 2);
      expect(linkBoxAt(page.state)).not.toBeNull();
    }
  });

  it("doesn't open in inline code or a code block", () => {
    const page = editorWith([text("run "), code("npm test"), text(" now.")]);
    const { from } = find(page, "npm test");
    select(page, from + 1);
    expect(linkBoxAt(page.state)).toBeNull();
    select(page, from - 2, from + 3);
    expect(linkBoxAt(page.state)).toBeNull();
    const inCode = (page.state.doc.firstChild?.nodeSize ?? 0) + 2;
    select(page, inCode);
    expect(linkBoxAt(page.state)).toBeNull();
  });
});

describe("the place the Link box writes at", () => {
  it("follows a change before it with nothing selected, and is gone with its text", () => {
    const page = editorWith([text("book the tickets.")]);
    const at = find(page, "tickets").from;
    page.view.dispatch(tintLink(page.state.tr, { from: at, to: at, wiki: false, selection: true }));
    page.view.dispatch(page.state.tr.insertText("Please ", 1));
    expect(tintedLink(page.state)).toEqual({
      from: at + 7,
      to: at + 7,
      wiki: false,
      selection: true,
    });
    // An empty place shows no tint.
    expect(page.view.dom.querySelector(".nido-link-box-text")).toBeNull();
    page.view.dispatch(page.state.tr.delete(at + 5, at + 10));
    expect(tintedLink(page.state)).toBeNull();
  });
});

/** A Page picked in the Page search, as the editor writes a link to it. */
const lisbon: Required<PageLinkWrite> = {
  href: "trips/Lisbon%20food.md",
  page: {
    name: "Lisbon food",
    path: "trips/Lisbon food.md",
    id: "0199a6c4-0000-7000-8000-000000000009",
    address: "/at/trips/Lisbon food.md",
    route: "/at/trips/Lisbon food.md",
  },
};

/** The link marks in the first paragraph: their kind, where they go, and their text. */
function linksIn(target: Editor) {
  const found: Record<string, unknown>[] = [];
  target.state.doc.firstChild?.forEach((node) => {
    const mark = node.marks.find((each) => each.type.name === "nidoLink");
    if (mark) found.push({ text: node.text, ...mark.attrs });
  });
  return found;
}

describe("a link to a Page picked in the Page search", () => {
  it("goes on the selected text, written with the Page's path and its ID", () => {
    const page = editorWith([text("book the tram tickets.")]);
    const { from, to } = find(page, "tram tickets");
    page.view.dispatch(
      applyLinkBox(page.state, { range: { from, to }, link: null, text: null, ...lisbon }),
    );
    expect(sent(page)).toEqual([
      { type: "text", value: "book the " },
      {
        type: "link",
        href: "trips/Lisbon%20food.md",
        title: "nido:0199a6c4-0000-7000-8000-000000000009",
        children: [{ type: "text", value: "tram tickets" }],
      },
      { type: "text", value: "." },
    ]);
    // It shows as a link to the Page, which opens it, before a save reads it back.
    expect(linksIn(page)).toMatchObject([
      {
        text: "tram tickets",
        kind: "item",
        href: "/at/trips/Lisbon food.md",
        route: "/at/trips/Lisbon food.md",
        path: "trips/Lisbon food.md",
        itemId: "0199a6c4-0000-7000-8000-000000000009",
        title: null,
      },
    ]);
  });

  it("with nothing selected puts in the Page's name, unless text was typed for it", () => {
    const page = editorWith([text("See ")]);
    const end = find(page, "See ").to;
    page.view.dispatch(
      applyLinkBox(page.state, { range: { from: end, to: end }, link: null, text: "", ...lisbon }),
    );
    expect(sent(page)[1]).toMatchObject({ type: "link", children: [{ value: "Lisbon food" }] });
  });

  it("takes the place of the typed `[[` or `@` and letters, in one step, the cursor after it", () => {
    const page = editorWith([text("See also @lis today")]);
    const typed = find(page, "@lis");
    select(page, typed.to);
    page.view.dispatch(pageLinkAt(page.state, typed, lisbon));
    expect(sent(page)).toEqual([
      { type: "text", value: "See also " },
      {
        type: "link",
        href: "trips/Lisbon%20food.md",
        title: "nido:0199a6c4-0000-7000-8000-000000000009",
        children: [{ type: "text", value: "Lisbon food" }],
      },
      { type: "text", value: " today" },
    ]);
    expect(page.state.selection.from).toBe(typed.from + "Lisbon food".length);
  });

  it("leaves a cursor that moved on meanwhile where it is, after what was typed there", () => {
    const page = editorWith([text("See also @lis Buy")]);
    const typed = find(page, "@lis");
    select(page, find(page, "Buy").to);
    page.view.dispatch(pageLinkAt(page.state, typed, lisbon));
    expect(page.state.doc.firstChild?.textContent).toBe("See also Lisbon food Buy");
    expect(page.state.selection.from).toBe(find(page, "Buy").to);

    const boxed = editorWith([text("book the tram tickets. Buy")]);
    const words = find(boxed, "tram tickets");
    select(boxed, find(boxed, "Buy").to);
    boxed.view.dispatch(
      applyLinkBox(boxed.state, { range: words, link: null, text: null, ...lisbon }),
    );
    expect(boxed.state.selection.from).toBe(find(boxed, "Buy").to);
  });
});

describe("applyLinkBox", () => {
  it("links the selected text to the address", () => {
    const page = editorWith([text("book the tram tickets.")]);
    const { from, to } = find(page, "tram tickets");
    page.view.dispatch(
      applyLinkBox(page.state, {
        range: { from, to },
        link: null,
        href: "https://example.com/t",
        text: null,
      }),
    );
    expect(sent(page)).toEqual([
      { type: "text", value: "book the " },
      {
        type: "link",
        href: "https://example.com/t",
        title: null,
        children: [{ type: "text", value: "tram tickets" }],
      },
      { type: "text", value: "." },
    ]);
  });

  it("puts in the text as a link with nothing selected, the address when the text is empty", () => {
    const page = editorWith([text("book the tickets.")]);
    const at = find(page, ".").to;
    select(page, at);
    page.view.dispatch(
      applyLinkBox(page.state, {
        range: { from: at, to: at },
        link: null,
        href: "tel:+15550100",
        text: " Call ",
      }),
    );
    const end = find(page, ".").to + "Call".length;
    page.view.dispatch(
      applyLinkBox(page.state, {
        range: { from: end, to: end },
        link: null,
        href: "https://example.com",
        text: "",
      }),
    );
    expect(sent(page)).toEqual([
      { type: "text", value: "book the tickets." },
      {
        type: "link",
        href: "tel:+15550100",
        title: null,
        children: [{ type: "text", value: "Call" }],
      },
      {
        type: "link",
        href: "https://example.com",
        title: null,
        children: [{ type: "text", value: "https://example.com" }],
      },
    ]);
    // The cursor goes after the new link.
    expect(page.state.selection.from).toBe(end + "https://example.com".length);
  });

  it("changes a link's address and keeps its title, but not a Page's ID", () => {
    const page = editorWith([
      linkTo(web("https://old.example"), "tickets", "https://old.example", "Buy early"),
      text(" and "),
      linkTo(packing, "packing list", "trips/packing.md", "nido:p1"),
    ]);
    const first = find(page, "tickets");
    page.view.dispatch(
      applyLinkBox(page.state, {
        range: first,
        link: { ...first, wiki: false },
        href: "https://new.example",
        text: null,
      }),
    );
    const second = find(page, "packing list");
    page.view.dispatch(
      applyLinkBox(page.state, {
        range: second,
        link: { ...second, wiki: false },
        href: "https://example.com/list",
        text: null,
      }),
    );
    expect(sent(page)).toEqual([
      {
        type: "link",
        href: "https://new.example",
        title: "Buy early",
        children: [{ type: "text", value: "tickets" }],
      },
      { type: "text", value: " and " },
      {
        type: "link",
        href: "https://example.com/list",
        title: null,
        children: [{ type: "text", value: "packing list" }],
      },
    ]);
  });

  it("makes a wiki link a web link with the text it showed", () => {
    const page = editorWith([
      text("The "),
      { type: "wiki-link", target: "packing", label: "list", link: packing, range },
      text("."),
    ]);
    page.view.dispatch(
      applyLinkBox(page.state, {
        range: { from: 5, to: 6 },
        link: { from: 5, to: 6, wiki: true },
        href: "https://example.com/list",
        text: null,
      }),
    );
    expect(sent(page)).toEqual([
      { type: "text", value: "The " },
      {
        type: "link",
        href: "https://example.com/list",
        title: null,
        children: [{ type: "text", value: "list" }],
      },
      { type: "text", value: "." },
    ]);
  });
});
