import type { LinkTarget, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { LinkTint } from "./link-tint";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { selectionToolbarAt } from "./selection-toolbar";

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
const styled = (type: "strong" | "emphasis" | "underline" | "strike", children: PageInline[]) =>
  ({ type, range, children }) satisfies PageInline;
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
    block("lt", {
      type: "table",
      align: [null],
      rows: [[[text("Locked header")]], [[text("Locked cell")]]],
      editable: false,
    }),
    block("o", {
      type: "opaque",
      reason: "html",
      source: "<div>Shown as source</div>",
      kind: { type: "html" },
      text: "<div>Shown as source</div>",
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

const none = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  code: false,
  link: false,
};

describe("selectionToolbarAt", () => {
  it("shows for selected words, with no style on", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    const { from, to } = find(page, "old town");
    select(page, from, to);
    expect(selectionToolbarAt(page.state)).toEqual({ on: none });
  });

  it("doesn't show with nothing selected", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    select(page, 4);
    expect(selectionToolbarAt(page.state)).toBeNull();
  });

  it("doesn't show where no style or link can go: a code block, a block shown as source", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    const inCode = findAnywhere(page, "let a");
    select(page, inCode, inCode + 5);
    expect(selectionToolbarAt(page.state)).toBeNull();
    let source = -1;
    page.state.doc.forEach((node, offset) => {
      if (node.type.name === "opaque") source = offset;
    });
    page.view.dispatch(page.state.tr.setSelection(NodeSelection.create(page.state.doc, source)));
    expect(selectionToolbarAt(page.state)).toBeNull();
  });

  it("doesn't show where the Page can't write a style: a table Core can't save", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    for (const words of ["Locked cell"]) {
      const at = findAnywhere(page, words);
      select(page, at, at + 4);
      expect(selectionToolbarAt(page.state)).toBeNull();
    }
    for (const words of ["Callout title", "Callout body", "Named body", "Body cell"]) {
      const at = findAnywhere(page, words);
      select(page, at, at + 4);
      expect(selectionToolbarAt(page.state)).toEqual({ on: none });
    }
  });

  it("shows for plain text with inline code in it, with Code off", () => {
    const page = editorWith([text("run "), code("npm test"), text(" now.")]);
    const { from, to } = find(page, "run npm test now");
    select(page, from, to);
    expect(selectionToolbarAt(page.state)).toEqual({ on: none });
  });

  it("turns a style on when all of the selected text has it", () => {
    const page = editorWith([text("Saturday is for the "), styled("strong", [text("old town")])]);
    const { from, to } = find(page, "old town");
    select(page, from, to);
    expect(selectionToolbarAt(page.state)?.on).toEqual({ ...none, bold: true });
    // Only part of it is bold: Bold is off.
    select(page, from - 4, to);
    expect(selectionToolbarAt(page.state)?.on).toEqual(none);
  });

  it("turns on two styles and the link at once", () => {
    const page = editorWith([
      text("Saturday is for the "),
      {
        ...linkTo(web("https://example.com/t"), "", "https://example.com/t"),
        children: [styled("strong", [styled("emphasis", [text("old town")])])],
      },
      text("."),
    ]);
    const { from, to } = find(page, "old town");
    select(page, from, to);
    expect(selectionToolbarAt(page.state)?.on).toEqual({
      ...none,
      bold: true,
      italic: true,
      link: true,
    });
  });

  it("turns on Underline for underlined text, and not for part of it", () => {
    const page = editorWith([
      text("Saturday is for the "),
      styled("underline", [text("old town")]),
    ]);
    const { from, to } = find(page, "old town");
    select(page, from, to);
    expect(selectionToolbarAt(page.state)?.on).toEqual({ ...none, underline: true });
    select(page, from - 4, to);
    expect(selectionToolbarAt(page.state)?.on).toEqual(none);
  });

  it("turns on Strikethrough and Code", () => {
    const page = editorWith([
      styled("strike", [text("old town")]),
      text(" and "),
      code("npm test"),
    ]);
    const old = find(page, "old town");
    select(page, old.from, old.to);
    expect(selectionToolbarAt(page.state)?.on).toEqual({ ...none, strike: true });
    const run = find(page, "npm test");
    select(page, run.from, run.to);
    expect(selectionToolbarAt(page.state)?.on).toEqual({ ...none, code: true });
  });
});
