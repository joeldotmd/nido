import type { LinkTarget, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { LinkTint, tintedLink, tintLink } from "./link-tint";
import { allowed, linkPlace, linkRange, removeLink, selectedIn } from "./page-link-popup";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const range = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range });
const linkTo = (link: LinkTarget, words: string, href = ""): PageInline => ({
  type: "link",
  href,
  title: null,
  rawTitle: null,
  range,
  link,
  children: [text(words)],
});
const wikiTo = (link: LinkTarget, label: string): PageInline => ({
  type: "wiki-link",
  target: label,
  label: null,
  link,
  range,
});
const block = (key: string, data: PageBlock["data"], children: PageBlock[] = []): PageBlock => ({
  key,
  id: null,
  range,
  byteRange: range,
  contentRange: range,
  data,
  children,
});

const item: LinkTarget = {
  kind: "item",
  nestId: "n",
  path: "trips/packing.md",
  id: null,
  fragment: null,
};

/**
 * An editor on a Page whose first paragraph holds `inline`, with a heading, a callout, a named
 * block and a table after it.
 */
function editorWith(inline: PageInline[]): Editor {
  const blocks = [
    block("p", { type: "paragraph", inline }),
    block("h", { type: "heading", depth: 2, anchor: "saturday", inline: [text("Saturday")] }),
    block("callout", { type: "callout", kind: "note", title: [] }, [
      block("cp", { type: "paragraph", inline: [linkTo(item, "in a callout")] }),
    ]),
    block("named", { type: "colon-fence", name: "details", argument: "" }, [
      block("np", { type: "paragraph", inline: [linkTo(item, "in a named block")] }),
    ]),
    block("t", {
      type: "table",
      align: [null],
      editable: true,
      rows: [[[text("Head")]], [[linkTo(item, "in a table")]]],
    }),
    block("locked", {
      type: "table",
      align: [null],
      editable: false,
      rows: [[[text("Head")]], [[linkTo(item, "in a locked table")]]],
    }),
  ];
  const page: PageDocument = {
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
  const content = pageDocumentToTiptap(page, links);
  const editor = new Editor({ extensions: [...pageExtensions(), PageTyping, LinkTint], content });
  document.body.append(editor.view.dom);
  return editor;
}

let editor: Editor | null = null;
afterEach(() => {
  editor?.view.dom.remove();
  editor?.destroy();
  editor = null;
});

const anchor = (words: string) =>
  [...editor!.view.dom.querySelectorAll("a")].find((a) => a.textContent === words)!;

describe("linkPlace", () => {
  it("says where each kind of link goes", () => {
    editor = editorWith([
      linkTo({ kind: "external", href: "https://example.com/a" }, "web", "https://example.com/a"),
      linkTo(item, "page"),
      linkTo({ kind: "fragment", fragment: { kind: "heading", anchor: "saturday" } }, "heading"),
      linkTo({ kind: "broken", reason: "not-found", raw: "x.md" }, "missing"),
      linkTo({ kind: "broken", reason: "unsafe-scheme", raw: "javascript:x" }, "code"),
      linkTo({ kind: "broken", reason: "local-file", raw: "file:///x" }, "file"),
      linkTo({ kind: "broken", reason: "office-app", raw: "ms-word:ofe|u|x" }, "office"),
      linkTo({ kind: "external", href: "tel:+1" }, "phone", "tel:+1"),
    ]);
    const root = editor.view.dom;
    expect(linkPlace(anchor("web"), root)).toEqual({ kind: "web", href: "https://example.com/a" });
    expect(linkPlace(anchor("page"), root)).toEqual({ kind: "item", path: "trips/packing.md" });
    expect(linkPlace(anchor("heading"), root)).toEqual({ kind: "heading", text: "Saturday" });
    expect(linkPlace(anchor("missing"), root)).toEqual({
      kind: "broken",
      reason: "No item at this link.",
    });
    expect(linkPlace(anchor("code"), root)).toEqual({
      kind: "broken",
      reason: "Links that run code are not allowed due to security reasons.",
    });
    expect(linkPlace(anchor("file"), root)).toEqual({
      kind: "broken",
      reason: "The browser blocks links to files on this computer.",
    });
    expect(linkPlace(anchor("office"), root)).toEqual({
      kind: "broken",
      reason: "Links that open Office apps are not allowed due to browser security reasons.",
    });
    // The link's tooltip says the same.
    expect(anchor("office").getAttribute("title")).toBe(
      "Links that open Office apps are not allowed due to browser security reasons.",
    );
    // Another app opens it: no popup yet.
    expect(linkPlace(anchor("phone"), root)).toBeNull();
  });
});

describe("selectedIn", () => {
  afterEach(() => {
    document.body.replaceChildren();
    document.getSelection()?.removeAllRanges();
  });

  /** A paragraph with a link, and the selection set from `start` to `end` in its text nodes. */
  function select(start: [number, number], end: [number, number]) {
    const paragraph = document.createElement("p");
    paragraph.innerHTML =
      'Book the <a data-link="external" href="https://example.com">tram tickets</a> today.';
    document.body.append(paragraph);
    const [before, link, after] = [...paragraph.childNodes];
    const nodes = [before, link?.firstChild, after];
    const at = ([node, offset]: [number, number]): [Node, number] => [
      nodes[node] ?? paragraph,
      offset,
    ];
    document.getSelection()?.setBaseAndExtent(...at(start), ...at(end));
    return paragraph.querySelector("a") ?? paragraph;
  }

  it("is true for text selected inside the link, either way", () => {
    expect(selectedIn(select([1, 0], [1, 4]))).toBe(true);
    expect(selectedIn(select([1, 7], [1, 2]))).toBe(true);
  });

  it("is false for a cursor in the link, with nothing selected", () => {
    expect(selectedIn(select([1, 3], [1, 3]))).toBe(false);
  });

  it("is false for a selection that runs past the link's start or end", () => {
    expect(selectedIn(select([0, 5], [1, 4]))).toBe(false);
    expect(selectedIn(select([1, 4], [2, 3]))).toBe(false);
  });
});

describe("linkRange and removeLink", () => {
  it("removes a link and keeps its text and the text around it", () => {
    editor = editorWith([text("Book the "), linkTo(item, "tram tickets"), text(" today.")]);
    const found = linkRange(editor.view, anchor("tram tickets"));
    expect(found).toEqual({ from: 10, to: 22, wiki: false });
    const removal = removeLink(editor.state, found!);
    expect(allowed(editor.state, removal)).toBe(true);
    editor.view.dispatch(removal);
    expect(editor.view.dom.querySelector("p")?.innerHTML).toBe("Book the tram tickets today.");
  });

  it("turns a wiki link into the text it shows", () => {
    editor = editorWith([text("See "), wikiTo(item, "packing"), text(".")]);
    const found = linkRange(editor.view, anchor("packing"));
    expect(found).toEqual({ from: 5, to: 6, wiki: true });
    editor.view.dispatch(removeLink(editor.state, found!));
    expect(editor.view.dom.querySelector("p")?.innerHTML).toBe("See packing.");
  });

  it("removes the tinted link where it lies now, after the Page changed under the popup", () => {
    editor = editorWith([text("Book the "), linkTo(item, "tram tickets"), text(" today.")]);
    const found = linkRange(editor.view, anchor("tram tickets"))!;
    editor.view.dispatch(tintLink(editor.state.tr, found));
    editor.view.dispatch(editor.state.tr.insertText("Please ", 1));
    const now = tintedLink(editor.state)!;
    expect(now).toEqual({ from: found.from + 7, to: found.to + 7, wiki: false });
    editor.view.dispatch(removeLink(editor.state, now));
    const paragraph = editor.view.dom.querySelector("p")!;
    expect(paragraph.querySelector("a")).toBeNull();
    expect(paragraph.textContent).toBe("Please Book the tram tickets today.");
  });

  it("changes nothing where no link lies any more", () => {
    editor = editorWith([text("Book the "), linkTo(item, "tram tickets"), text(" today.")]);
    const found = linkRange(editor.view, anchor("tram tickets"))!;
    editor.view.dispatch(tintLink(editor.state.tr, found));
    editor.view.dispatch(editor.state.tr.delete(found.from, found.to));
    expect(tintedLink(editor.state)).toBeNull();
    expect(removeLink(editor.state, found).docChanged).toBe(false);
  });

  it("can't remove a link in a block that can't be typed in yet, such as a table Core can't save", () => {
    editor = editorWith([text("Above.")]);
    const found = linkRange(editor.view, anchor("in a locked table"));
    expect(found).not.toBeNull();
    expect(allowed(editor.state, removeLink(editor.state, found!))).toBe(false);
  });

  it("removes a link in a callout's or a named block's body, or a table Core can save, which take typing", () => {
    editor = editorWith([text("Above.")]);
    for (const words of ["in a callout", "in a named block", "in a table"]) {
      const found = linkRange(editor.view, anchor(words));
      expect(found).not.toBeNull();
      expect(allowed(editor.state, removeLink(editor.state, found!))).toBe(true);
    }
  });
});
