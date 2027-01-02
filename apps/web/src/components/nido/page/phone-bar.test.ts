import type { LinkTarget, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { LinkTint } from "./link-tint";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import {
  barCenters,
  dividerSelected,
  phoneBarAt,
  phoneBarLayout,
  PHONE_BAR_BASE_GAP,
} from "./phone-bar";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const range = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range });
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
const styled = (type: "strong" | "emphasis" | "strike", children: PageInline[]) =>
  ({ type, range, children }) satisfies PageInline;
const web = (href: string): LinkTarget => ({ kind: "external", href });

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function editorWith(inline: PageInline[]): Editor {
  const item = (key: string, words: string, checked: boolean | null = null) =>
    block(key, { type: "list-item", checked, inline: [text(words)] });
  const list = (key: string, ordered: boolean, child: PageBlock): PageBlock => ({
    ...block(key, {
      type: "list",
      ordered,
      start: ordered ? 1 : null,
      marker: ordered ? "." : "-",
    }),
    children: [child],
  });
  const blocks = [
    block("p", { type: "paragraph", inline }),
    block("h", {
      type: "heading",
      depth: 2,
      anchor: "sunday-plans",
      inline: [text("Sunday plans")],
    }),
    list("ul", false, item("b1", "Bulleted item")),
    list("ol", true, item("n1", "Numbered item")),
    list("tl", false, item("t1", "To-do item", false)),
    {
      ...list("ml", false, item("m1", "Bullet beside a to-do")),
      children: [item("m1", "Bullet beside a to-do"), item("m2", "To-do beside a bullet", true)],
    },
    {
      ...block("q", { type: "quote" }),
      children: [block("qp", { type: "paragraph", inline: [text("Quoted words")] })],
    },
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

/** Puts the cursor `offset` letters into `words`, wherever they are in the Page. */
function cursorIn(page: Editor, words: string, offset = 2) {
  select(page, findAnywhere(page, words) + offset);
}

describe("phoneBarAt", () => {
  it("in a paragraph: Text, no style on, Link can open, nothing to undo or redo", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    cursorIn(page, "Saturday is");
    expect(phoneBarAt(page.state)).toEqual({
      icon: "nido.block.text",
      add: true,
      on: none,
      link: true,
      table: false,
      undo: false,
      redo: false,
    });
  });

  it("shows the icon of the block its menu is for", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    const cases: [string, string][] = [
      ["Sunday plans", "heading.two"],
      ["Bulleted item", "bulleted-list"],
      ["Numbered item", "numbered-list"],
      ["To-do item", "to-do"],
      ["Bullet beside a to-do", "bulleted-list"],
      ["To-do beside a bullet", "to-do"],
      ["Quoted words", "quote"],
      ["let a", "code-block"],
      ["Callout body", "text"],
      ["Named body", "text"],
      // From its title, the menu is the whole callout's.
      ["Callout title", "callout"],
      // A table Core can't save still moves, copies and goes as a whole.
      ["Locked cell", "table"],
    ];
    for (const [words, id] of cases) {
      cursorIn(page, words);
      expect(phoneBarAt(page.state).icon, words).toBe(`nido.block.${id}`);
    }
  });

  it("turns a style on where the cursor's text has it, or a style is waiting to be typed", () => {
    const page = editorWith([text("Saturday is for the "), styled("strong", [text("old town")])]);
    cursorIn(page, "old town", 3);
    expect(phoneBarAt(page.state).on).toEqual({ ...none, bold: true });
    cursorIn(page, "Saturday", 3);
    expect(phoneBarAt(page.state).on).toEqual(none);
    page.commands.toggleItalic();
    expect(phoneBarAt(page.state).on).toEqual({ ...none, italic: true });
  });

  it("for selected text, a style is on when all of it has the style", () => {
    const page = editorWith([text("Saturday is for the "), styled("strong", [text("old town")])]);
    const at = findAnywhere(page, "old town");
    select(page, at, at + 8);
    expect(phoneBarAt(page.state).on).toEqual({ ...none, bold: true });
    select(page, at - 4, at + 8);
    expect(phoneBarAt(page.state).on).toEqual(none);
  });

  it("Link is on in a link", () => {
    const page = editorWith([
      text("Saturday is for the "),
      linkTo(web("https://example.com/t"), "old town", "https://example.com/t"),
    ]);
    cursorIn(page, "old town", 3);
    expect(phoneBarAt(page.state).on?.link).toBe(true);
  });

  it("no style where none can go: a code block, a table Core can't save", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    for (const words of ["let a", "Locked cell"]) {
      cursorIn(page, words);
      const bar = phoneBarAt(page.state);
      expect(bar.on, words).toBeNull();
      expect(bar.link, words).toBe(false);
    }
  });

  it('in a cell of a table Core can save: "Table" in the block menu\'s place, with words selected too', () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    cursorIn(page, "Body cell");
    expect(phoneBarAt(page.state)).toMatchObject({ table: true });
    const at = findAnywhere(page, "Body cell");
    select(page, at, at + 4);
    expect(phoneBarAt(page.state).table).toBe(true);
    cursorIn(page, "Locked cell");
    expect(phoneBarAt(page.state).table).toBe(false);
    cursorIn(page, "Saturday is");
    expect(phoneBarAt(page.state).table).toBe(false);
  });

  it("shows a selected divider's icon, with no style", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    page.commands.insertContentAt(0, { type: "horizontalRule" });
    page.commands.setNodeSelection(0);
    expect(dividerSelected(page.state)).toBe(true);
    expect(phoneBarAt(page.state)).toMatchObject({ icon: "nido.block.divider", on: null });
    cursorIn(page, "Saturday is");
    expect(dividerSelected(page.state)).toBe(false);
  });

  it("in a callout's title: the styles", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    cursorIn(page, "Callout title");
    const bar = phoneBarAt(page.state);
    expect(bar.on).toEqual({
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      code: false,
      link: false,
    });
    expect(bar.link).toBe(true);
  });

  it("in a table Core can save: the styles", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    cursorIn(page, "Body cell");
    const bar = phoneBarAt(page.state);
    expect(bar.on).toEqual({
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      code: false,
      link: false,
    });
    expect(bar.link).toBe(true);
  });

  it("Undo once there's something to undo, Redo once something is undone", () => {
    const page = editorWith([text("Saturday is for the old town.")]);
    cursorIn(page, "Saturday", 3);
    page.commands.insertContent("x");
    expect(phoneBarAt(page.state)).toMatchObject({ undo: true, redo: false });
    page.commands.undo();
    expect(phoneBarAt(page.state)).toMatchObject({ undo: false, redo: true });
  });
});

describe("phoneBarLayout", () => {
  /** The bar's buttons' centers at `width`, as laid out to scroll. */
  const centersAt = (width: number) => {
    const layout = phoneBarLayout(width);
    if (!layout.scrolls) throw new Error(`fits at ${width}`);
    return { gap: layout.gap, centers: barCenters(layout.gap) };
  };

  it("leaves the gaps as they are where every button fits", () => {
    expect(phoneBarLayout(440)).toEqual({ scrolls: false });
    expect(phoneBarLayout(439)).toEqual({ scrolls: false });
    expect(phoneBarLayout(438).scrolls).toBe(true);
  });

  it("shows half of Redo at 408px with narrower gaps around the dividers", () => {
    const { gap, centers } = centersAt(408);
    expect(centers.at(-1)).toBeCloseTo(408, 5);
    expect(gap - PHONE_BAR_BASE_GAP).toBeLessThan(0.1);
  });

  it("widens each gap by about 1px at 425px to show half of Redo", () => {
    const { gap, centers } = centersAt(425);
    expect(centers.at(-1)).toBeCloseTo(425, 5);
    expect(gap - PHONE_BAR_BASE_GAP).toBeCloseTo(1, 0);
  });

  it("shows half of Undo at 390px", () => {
    expect(centersAt(390).centers.at(-2)).toBeCloseTo(390, 5);
  });

  it("cuts a button through its middle at every width the bar scrolls at", () => {
    for (let width = 320; width <= 438; width += 0.5) {
      const { gap, centers } = centersAt(width);
      expect(gap, `${width}`).toBeGreaterThanOrEqual(PHONE_BAR_BASE_GAP);
      expect(gap - PHONE_BAR_BASE_GAP, `${width}`).toBeLessThan(5);
      expect(
        centers.some((center) => Math.abs(center - width) < 1e-6),
        `${width}`,
      ).toBe(true);
    }
  });
});
