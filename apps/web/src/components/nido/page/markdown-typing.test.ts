import type {
  BlockData,
  EditBlock,
  PageBlock,
  PageDocument,
  PageEdit,
  PageInline,
} from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownTyping } from "./markdown-typing";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageEditsSince } from "./page-edits";
import { pageExtensions } from "./page-schema";
import { FROM_CORE, PageTyping } from "./page-typing";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
function block(
  key: string,
  data: BlockData,
  children: PageBlock[] = [],
  range = noRange,
): PageBlock {
  return { key, id: null, range, byteRange: range, contentRange: range, data, children };
}
const p = (key: string, words: string) => block(key, { type: "paragraph", inline: [text(words)] });

const table = "| a | b |\n| - | - |\n| 1 | 2 |";

/** A paragraph, a list, a code block, a table, and an empty paragraph to type in, last. */
function page(): PageDocument {
  const pageText = `above\n\n- item\n\n\`\`\`\ncode\n\`\`\`\n\n${table}\n\nx\n`;
  const tableStart = pageText.indexOf("|");
  return {
    schema: "nido.page-document.v1",
    pageId: "id",
    revision: "r",
    text: pageText,
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks: [
      p("b0", "above"),
      block("b1", { type: "list", ordered: false, start: null, marker: "-" }, [
        block("b1.0", { type: "list-item", checked: null, inline: [text("item")] }),
      ]),
      block("b2", { type: "code", lang: null, text: "code" }),
      block(
        "b3",
        {
          type: "table",
          align: [null, null],
          editable: false,
          rows: [
            [[text("a")], [text("b")]],
            [[text("1")], [text("2")]],
          ],
        },
        [],
        { start: tableStart, end: tableStart + table.length },
      ),
      p("b4", "x"),
    ],
  };
}

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/**
 * A Page as `PageEditor` makes it, with the cursor in its last paragraph, emptied. With `document`,
 * that Page as it is, with the cursor at the start of the paragraph that reads `at`.
 */
function editing(document?: PageDocument, at?: string) {
  editor = new Editor({
    extensions: [...pageExtensions(), PageTyping, MarkdownTyping],
    content: pageDocumentToTiptap(document ?? page(), links),
    enableInputRules: false,
    enablePasteRules: false,
  });
  const { view } = editor;
  if (document === undefined) {
    const end = view.state.doc.content.size - 1;
    view.dispatch(view.state.tr.delete(end - 1, end));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end - 1)));
  } else {
    let start = 0;
    view.state.doc.descendants((node, position) => {
      if (node.type.name === "paragraph" && node.textContent === at) start = position + 1;
      return true;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start)));
  }

  /** The text input ProseMirror reads from a key, letter by letter, through the Page's handlers. */
  const type = (words: string) => {
    for (const letter of words) {
      const { from, to } = view.state.selection;
      const typed = () => view.state.tr.insertText(letter, from, to);
      const handled = view.someProp("handleTextInput", (handle) =>
        handle(view, from, to, letter, typed),
      );
      if (handled !== true) view.dispatch(typed());
    }
  };
  /** A key press, through the Page's keys; false when none took it. */
  const press = (key: string) =>
    view.someProp("handleKeyDown", (handle) =>
      handle(view, new KeyboardEvent("keydown", { key })),
    ) === true;
  /** The Page's last block. */
  const last = () => view.state.doc.lastChild!;
  /** Where the cursor is. */
  const cursor = () => view.state.selection.$from;
  return { view, type, press, last, cursor };
}

/** The top-level blocks after the table: what typing made of the last paragraph. */
function made(doc: ProseMirrorNode): string[] {
  const types: string[] = [];
  doc.forEach((node, _offset, index) => {
    if (index < 4) return;
    const inner: string[] = [];
    node.descendants((child) => {
      if (child.isBlock) inner.push(child.type.name);
      return true;
    });
    types.push([node.type.name, ...inner].join(">"));
  });
  return types;
}

describe("Markdown typed at the start of a block", () => {
  it.each([
    ["# ", "heading", { level: 1 }],
    ["### ", "heading", { level: 3 }],
    ["``` ", "nidoCode", { language: null }],
    ["```js ", "nidoCode", { language: "js" }],
  ])("%j makes a %s", (markdown, type, attrs) => {
    const page = editing();
    page.type(markdown);
    page.type("words");
    expect(page.last().type.name).toBe(type);
    expect(page.last().attrs).toMatchObject(attrs);
    expect(page.last().textContent).toBe("words");
  });

  it.each([
    ["- ", "bulletList>listItem>paragraph", {}],
    ["* ", "bulletList>listItem>paragraph", {}],
    ["1. ", "orderedList>listItem>paragraph", { start: 1 }],
    ["4. ", "orderedList>listItem>paragraph", { start: 4 }],
    ["> ", "blockquote>paragraph", {}],
  ])("%j makes a %s", (markdown, shape, attrs) => {
    const page = editing();
    page.type(markdown);
    page.type("words");
    expect(made(page.view.state.doc)).toEqual([shape]);
    expect(page.last().attrs).toMatchObject(attrs);
    expect(page.last().textContent).toBe("words");
    expect(page.cursor().parent.textContent).toBe("words");
  });

  it.each([
    ["[] ", false],
    ["[ ] ", false],
    ["[x] ", true],
    ["[X] ", true],
  ])("%j makes a to-do", (markdown, checked) => {
    const page = editing();
    page.type(markdown);
    page.type("words");
    expect(made(page.view.state.doc)).toEqual(["bulletList>listItem>paragraph"]);
    expect(page.last().firstChild!.attrs.checked).toBe(checked);
  });

  it('"---" makes a divider, with the cursor in the paragraph below it', () => {
    const page = editing();
    page.type("---");
    page.type("words");
    expect(made(page.view.state.doc)).toEqual(["horizontalRule", "paragraph"]);
    expect(page.cursor().parent.textContent).toBe("words");
  });

  it("three backticks and Enter make a code block, with a language when one is typed", () => {
    const page = editing();
    page.type("```");
    expect(page.press("Enter")).toBe(true);
    page.type("let a");
    expect(page.last().type.name).toBe("nidoCode");
    expect(page.last().attrs.language).toBeNull();
    expect(page.last().textContent).toBe("let a");

    const second = editing();
    second.type("```ts");
    second.press("Enter");
    expect(second.last().type.name).toBe("nidoCode");
    expect(second.last().attrs.language).toBe("ts");
  });

  it.each(["#", "-", ">", "1."])("%j and Enter is a line with %j", (markdown) => {
    const page = editing();
    page.type(markdown);
    page.press("Enter");
    expect(made(page.view.state.doc)).toEqual(["paragraph", "paragraph"]);
    expect(page.view.state.doc.child(4).textContent).toBe(markdown);
  });

  it("Enter after words and three backticks is Enter", () => {
    const page = editing();
    page.type("Say ```");
    page.press("Enter");
    expect(made(page.view.state.doc)).toEqual(["paragraph", "paragraph"]);
  });

  it("a number that goes on from the numbered list above joins it", () => {
    const page = editing();
    page.type("1. ");
    page.type("one");
    page.press("Enter");
    page.press("Enter");
    page.type("2. ");
    expect(made(page.view.state.doc)).toEqual([
      "orderedList>listItem>paragraph>listItem>paragraph",
    ]);
  });

  it.each([
    ["- ", "bulletList>listItem>paragraph>listItem>paragraph"],
    ["> ", "blockquote>paragraph>paragraph"],
  ])("%j right below the same block joins it", (markdown, shape) => {
    const page = editing();
    page.type(`${markdown}a`);
    page.press("Enter");
    page.press("Enter");
    page.type(`${markdown}b`);
    expect(made(page.view.state.doc)).toEqual([shape]);
  });

  it("in the middle of words, or after them, Markdown is text", () => {
    const page = editing();
    page.type("a # b - c > d ");
    expect(made(page.view.state.doc)).toEqual(["paragraph"]);
    expect(page.last().textContent).toBe("a # b - c > d ");
  });
});

describe("a paragraph Markdown makes into another block", () => {
  const ID = "0192f0c8-7b1a-7c3e-9d2f-0123456789ab";
  const intro = { ...p("b1", "Intro"), id: ID };
  const item = block("b0.0", { type: "list-item", checked: null, inline: [text("a")] });
  const bullets = block("b0", { type: "list", ordered: false, start: null, marker: "-" }, [item]);
  const pageOf = (blocks: PageBlock[]): PageDocument => ({ ...page(), text: "", blocks });

  /** Each block the edits since `start` send, as its type and the block it continues. */
  function sent(start: ProseMirrorNode, current: ProseMirrorNode): string[] {
    const blocks: string[] = [];
    const visit = (edit: EditBlock) => {
      if (edit.kind === "keep") blocks.push(`keep ${edit.key}`);
      if (edit.kind !== "new") return;
      blocks.push(`${edit.data.type} ${String(edit.continues)}`);
      edit.children.forEach(visit);
    };
    pageEditsSince(start, current).forEach((edit: PageEdit) => edit.blocks.forEach(visit));
    return blocks;
  }

  it.each([
    ["# ", ["heading b1"]],
    ["```js ", ["code b1"]],
    ["- ", ["list b1", "list-item null"]],
    ["1. ", ["list b1", "list-item null"]],
    ["[] ", ["list b1", "list-item null"]],
    ["> ", ["quote null", "keep b1"]],
  ])(
    "keeps its key and ID after %j, so the save sends it as the same block",
    (markdown, blocks) => {
      const page = editing(pageOf([intro]), "Intro");
      const start = page.view.state.doc;
      page.type(markdown);
      expect(sent(start, page.view.state.doc)).toEqual(blocks);
      const { doc } = page.view.state;
      const ids: string[] = [];
      doc.descendants((node) => {
        if (node.attrs.blockId === ID) ids.push(node.type.name);
        return true;
      });
      expect(ids.length).toBeGreaterThan(0);
    },
  );

  it("gives them to its item where the new list joins the one above", () => {
    const page = editing(pageOf([bullets, intro]), "Intro");
    const start = page.view.state.doc;
    page.type("- ");
    expect(made(page.view.state.doc)).toEqual([]);
    expect(page.view.state.doc.childCount).toBe(1);
    expect(sent(start, page.view.state.doc)).toEqual(["list b0", "keep b0.0", "list-item b1"]);
  });
});

describe("a line made into code", () => {
  const line =
    "See [[Other page]] and ![pic](pic.png) and [a link](https://example.com) **bold** end.";
  const at = (source: string) => {
    const start = line.indexOf(source);
    return { start, end: start + source.length };
  };
  const item = (path: string) =>
    ({ kind: "item", nestId: "n", path, id: null, fragment: null }) as const;
  const inline: PageInline[] = [
    text("See "),
    {
      type: "wiki-link",
      target: "Other page",
      label: null,
      link: item("Other page.md"),
      range: at("[[Other page]]"),
    },
    text(" and "),
    {
      type: "image",
      src: "pic.png",
      alt: "pic",
      link: item("pic.png"),
      range: at("![pic](pic.png)"),
    },
    text(" and "),
    {
      type: "link",
      href: "https://example.com",
      title: null,
      rawTitle: null,
      link: { kind: "external", href: "https://example.com" },
      children: [text("a link")],
      range: at("[a link]"),
    },
    text(" "),
    { type: "strong", children: [text("bold")], range: at("**bold**") },
    text(" end."),
  ];
  const document = (): PageDocument => ({
    ...page(),
    text: `${line}\n`,
    blocks: [block("b0", { type: "paragraph", inline })],
  });
  /** The Page with the cursor at the start of the line. */
  function atLine() {
    const page = editing(document(), "");
    const { view } = page;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    expect(page.cursor().parentOffset).toBe(0);
    expect(page.cursor().parent.type.name).toBe("paragraph");
    return page;
  }

  it("keeps a wiki link, a picture, a link and bold as their Markdown in the code", () => {
    const page = atLine();
    const start = page.view.state.doc;
    page.type("```js ");
    const code = page.view.state.doc.firstChild!;
    expect(code.type.name).toBe("nidoCode");
    expect(code.attrs.language).toBe("js");
    expect(code.textContent).toBe(line);
    const sent = pageEditsSince(start, page.view.state.doc).flatMap((edit) => edit.blocks);
    expect(sent).toMatchObject([{ kind: "new", data: { type: "code", lang: "js", text: line } }]);
  });

  it("puts the line back whole on Backspace", () => {
    const page = atLine();
    const start = page.view.state.doc;
    page.type("```js ");
    page.press("Backspace");
    const back = page.view.state.doc.firstChild!;
    expect(back.type.name).toBe("paragraph");
    expect(back.textBetween(0, 6)).toBe("```js ");
    expect(back.content.cut(6).eq(start.firstChild!.content)).toBe(true);
  });
});

describe("a list typed beside a list", () => {
  const item = (key: string, words: string, checked: boolean | null = null) =>
    block(key, { type: "list-item", checked, inline: [text(words)] });
  type Marker = Extract<BlockData, { type: "list" }>["marker"];
  const list = (key: string, marker: Marker, items: PageBlock[], start: number | null = null) =>
    block(key, { type: "list", ordered: start !== null, start, marker }, items);
  const intro = p("b9", "Intro");
  const pageOf = (blocks: PageBlock[]): PageDocument => ({ ...page(), text: "", blocks });
  const numbers = list("b0", ".", [item("b0.0", "a"), item("b0.1", "b"), item("b0.2", "c")], 1);
  const bullets = list("b0", "-", [item("b0.0", "one")]);

  /** The top-level blocks, each as its type and its items' words. */
  const shapes = (doc: ProseMirrorNode) => {
    const found: string[] = [];
    doc.forEach((node) => {
      const words: string[] = [];
      node.forEach((child) => words.push(child.textContent));
      found.push(`${node.type.name}: ${words.join(" | ")}`);
    });
    return found;
  };

  it("joins a numbered list above at once, whatever its number, as the file reads them", () => {
    const page = editing(pageOf([numbers, intro]), "Intro");
    page.type("1. ");
    expect(shapes(page.view.state.doc)).toEqual(["orderedList: a | b | c | Intro"]);
    expect(page.cursor().parent.textContent).toBe("Intro");
    expect(page.cursor().parentOffset).toBe(0);
    page.type("Z");
    expect(page.cursor().parent.textContent).toBe("ZIntro");
  });

  it("joins a bullet list above as a to-do, with its box, and the cursor stays", () => {
    const page = editing(pageOf([bullets, intro]), "Intro");
    page.type("[] ");
    expect(shapes(page.view.state.doc)).toEqual(["bulletList: one | Intro"]);
    const items = page.view.state.doc.child(0).children;
    expect(items.map((item) => item.attrs.checked)).toEqual([null, false]);
    expect(page.cursor().parentOffset).toBe(0);
    page.type("Z");
    expect(page.cursor().parent.textContent).toBe("ZIntro");
  });

  it("joins a bullet list right below it, and the cursor stays", () => {
    const page = editing(pageOf([intro, bullets]), "Intro");
    page.type("- ");
    expect(shapes(page.view.state.doc)).toEqual(["bulletList: Intro | one"]);
    page.type("Z");
    expect(page.cursor().parent.textContent).toBe("ZIntro");
  });

  it.each([
    ["- ", list("b0", "*", [item("b0.0", "one")])],
    ["1. ", list("b0", ")", [item("b0.0", "a")], 1)],
  ])("%j below a list with another marker is a list of its own", (markdown, above) => {
    const page = editing(pageOf([above, intro]), "Intro");
    page.type(markdown);
    expect(page.view.state.doc.childCount).toBe(2);
    expect(page.cursor().parent.textContent).toBe("Intro");
  });
});

describe("Markdown typed while typing", () => {
  it.each([
    ["**bold**", "bold"],
    ["__bold__", "bold"],
    ["*italic*", "italic"],
    ["_italic_", "italic"],
    ["~~strike~~", "strike"],
    ["`code`", "code"],
  ])("%j makes %s, and what's typed next is plain", (markdown, mark) => {
    const page = editing();
    page.type(`Say ${markdown}`);
    page.type(" next");
    const pieces: [string, string[]][] = [];
    page.last().forEach((node) => {
      pieces.push([node.text ?? "", node.marks.map((m) => m.type.name)]);
    });
    const words = markdown.replace(/[*_~`]/g, "");
    expect(pieces).toEqual([
      ["Say ", []],
      [words, [mark]],
      [" next", []],
    ]);
  });

  it.each(["2 * 3 * 4 ", "a ** b ** ", "a __ b __ ", "a _ b _ ", "a ~~ b ~~ "])(
    "%j, its signs apart from the words, stays text",
    (typed) => {
      const page = editing();
      page.type(typed);
      expect(page.last().textContent).toBe(typed);
      expect(page.last().childCount).toBe(1);
      expect(page.last().firstChild!.marks).toEqual([]);
    },
  );

  it("stars and underscores inside words are text", () => {
    const page = editing();
    page.type("a**b** snake_case_name 2*3*4");
    expect(page.last().textContent).toBe("a**b** snake_case_name 2*3*4");
    expect(page.last().childCount).toBe(1);
    expect(page.last().firstChild!.marks).toEqual([]);
  });
});

describe("Backspace right after Markdown", () => {
  it.each(["# ", "- ", "1. ", "[] ", "> ", "```js "])(
    "after %j puts the Markdown back as typed",
    (markdown) => {
      const page = editing();
      page.type(markdown);
      expect(page.press("Backspace")).toBe(true);
      expect(made(page.view.state.doc)).toEqual(["paragraph"]);
      expect(page.last().textContent).toBe(markdown);
      expect(page.cursor().parentOffset).toBe(markdown.length);
    },
  );

  it('after "---" the dashes come back, and the divider goes', () => {
    const page = editing();
    page.type("---");
    page.press("Backspace");
    expect(made(page.view.state.doc)).toEqual(["paragraph"]);
    expect(page.last().textContent).toBe("---");
  });

  it("after three backticks and Enter, the backticks come back", () => {
    const page = editing();
    page.type("```");
    page.press("Enter");
    page.press("Backspace");
    expect(made(page.view.state.doc)).toEqual(["paragraph"]);
    expect(page.last().textContent).toBe("```");
  });

  it("after **bold** the stars come back", () => {
    const page = editing();
    page.type("Say **bold**");
    page.press("Backspace");
    expect(page.last().textContent).toBe("Say **bold**");
    expect(page.last().firstChild!.marks).toEqual([]);
  });

  it("still undoes it after a save's answer gives the blocks new keys", () => {
    const page = editing();
    page.type("# ");
    const { view } = page;
    const transaction = view.state.tr;
    view.state.doc.forEach((node, offset) => {
      if (node.attrs.key !== undefined) transaction.setNodeAttribute(offset, "key", "new");
    });
    view.dispatch(transaction.setMeta(FROM_CORE, true).setMeta("addToHistory", false));
    page.press("Backspace");
    expect(page.last().type.name).toBe("paragraph");
    expect(page.last().textContent).toBe("# ");
  });

  // The browser takes the letter then; the journeys press it there.
  it("once something else is typed, Backspace is left to take a letter", () => {
    const page = editing();
    page.type("# ");
    page.type("Ab");
    expect(page.press("Backspace")).toBe(false);
    expect(page.last().type.name).toBe("heading");
    expect(page.last().textContent).toBe("Ab");
  });

  it("once the cursor moves, Backspace is left to take a letter", () => {
    const page = editing();
    page.type("Say **bold**");
    const { view } = page;
    const back = view.state.selection.from - 1;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, back)));
    expect(page.press("Backspace")).toBe(false);
    expect(page.last().textContent).toBe("Say bold");
  });
});

describe("Backspace after a save's answer counted the keys again", () => {
  const ID = "0192f0c8-7b1a-7c3e-9d2f-0123456789ab";
  const intro = { ...p("b1", "Intro"), id: ID };
  const pageOf = (blocks: PageBlock[]): PageDocument => ({ ...page(), text: "", blocks });

  it.each(["# ", "- "])("after %j, the paragraph takes the made block's key and ID", (markdown) => {
    const page = editing(pageOf([intro]), "Intro");
    page.type(markdown);
    // The answer gives the made block its key in the save's generation.
    const { view } = page;
    const answer = view.state.tr.setNodeAttribute(0, "key", "1~b1");
    view.dispatch(answer.setMeta(FROM_CORE, true).setMeta("addToHistory", false));
    expect(page.press("Backspace")).toBe(true);
    const paragraph = view.state.doc.child(0);
    expect(paragraph.type.name).toBe("paragraph");
    expect(paragraph.textContent).toBe(`${markdown}Intro`);
    expect(paragraph.attrs).toMatchObject({ key: "1~b1", blockId: ID });
  });
});

describe("where Markdown stays text", () => {
  it.each(["1234567890. ", "[(] ", "[y] "])("%j at the start of a block is text", (markdown) => {
    const page = editing();
    page.type(markdown);
    expect(made(page.view.state.doc)).toEqual(["paragraph"]);
    expect(page.last().textContent).toBe(markdown);
  });

  it("in code", () => {
    const page = editing();
    const { view } = page;
    let end = 0;
    view.state.doc.descendants((node, position) => {
      if (node.type.name === "nidoCode") end = position + node.nodeSize - 1;
      return true;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    page.type("\n# **x** `y`");
    expect(page.cursor().parent.type.name).toBe("nidoCode");
    expect(page.cursor().parent.textContent).toBe("code\n# **x** `y`");
  });

  it("next to inline code", () => {
    const page = editing();
    page.type("`a`");
    page.type("**b**");
    expect(page.last().textContent).toBe("a**b**");
  });

  it("typed over a selection", () => {
    const page = editing();
    page.type("#x");
    const { view } = page;
    const { from } = view.state.selection;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from - 1, from)));
    page.type(" ");
    expect(page.last().type.name).toBe("paragraph");
    expect(page.last().textContent).toBe("# ");
  });

  it("in a list item's first line, block Markdown is text; marks work", () => {
    const page = editing();
    const { view } = page;
    let at = 0;
    view.state.doc.descendants((node, position) => {
      if (node.isText && node.text === "item") at = position;
      return true;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    page.type("# > **b** ");
    const item = view.state.doc.child(1).firstChild!;
    expect(item.childCount).toBe(1);
    expect(item.textContent).toBe("# > b item");
    expect(item.firstChild!.child(1).marks.map((m) => m.type.name)).toEqual(["bold"]);
  });

  it("in a table, which can't be typed in yet, nothing is typed", () => {
    const page = editing();
    const { view } = page;
    let at = 0;
    view.state.doc.descendants((node, position) => {
      if (node.isText && node.text === "1") at = position + 1;
      return true;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    const before = view.state.doc;
    page.type("**x**");
    expect(view.state.doc.eq(before)).toBe(true);
  });

  it.each([
    ["---", "Words here"],
    ["*** ", "Words here"],
    ["---", ""],
  ])("%j at the start of a callout's title %j stays words: a title is one line", (typed, title) => {
    const typing = editing(
      {
        ...page(),
        blocks: [
          p("b0", "above"),
          block("b1", { type: "callout", kind: "note", title: title === "" ? [] : [text(title)] }, [
            p("b1.0", "body"),
          ]),
        ],
      },
      "above",
    );
    const { view } = typing;
    // In the title, past the paragraph above and the callout's and title's starts.
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 9)));
    expect(typing.cursor().parent.type.name).toBe("calloutTitle");
    typing.type(typed);
    const callout = view.state.doc.child(1);
    expect(view.state.doc.childCount).toBe(2);
    expect(callout.child(0).textContent).toBe(typed + title);
    expect(callout.child(1).textContent).toBe("body");
  });
});

describe("a web address typed", () => {
  /** The last paragraph's pieces: each text, with the address of the link it is, if one. */
  function pieces(node: ProseMirrorNode): (string | [string, string])[] {
    const out: (string | [string, string])[] = [];
    node.forEach((child) => {
      const link = child.marks.find((mark) => mark.type.name === "nidoLink");
      const words = child.text ?? "";
      out.push(link ? [words, String(link.attrs.href)] : words);
    });
    return out;
  }

  it.each([
    ["https://example.com/a", "https://example.com/a"],
    ["http://example.com", "http://example.com"],
    ["www.example.com/a?b=1", "http://www.example.com/a?b=1"],
  ])("%j becomes a link to it on a space, as the file reads it", (address, href) => {
    const page = editing();
    page.type(`See ${address} `);
    expect(pieces(page.last())).toEqual(["See ", [address, href], " "]);
    expect(page.cursor().parentOffset).toBe(`See ${address} `.length);
    page.type("more");
    expect(pieces(page.last())).toEqual(["See ", [address, href], " more"]);
  });

  // Core reads an address inside these marks in the file as a link too.
  it.each(["bold", "italic", "strike", "underline"])(
    "becomes a link in %s words, which keep the mark",
    (mark) => {
      const page = editing();
      page.type("See ");
      page.view.dispatch(
        page.view.state.tr.addStoredMark(page.view.state.schema.marks[mark]!.create()),
      );
      page.type("https://example.com/a now");
      expect(pieces(page.last())).toEqual([
        "See ",
        ["https://example.com/a", "https://example.com/a"],
        " now",
      ]);
      const marked: string[] = [];
      page.last().forEach((child) => {
        if (child.marks.some((one) => one.type.name === mark)) marked.push(child.text ?? "");
      });
      expect(marked.join("")).toBe("https://example.com/a now");
    },
  );

  it.each([
    ["a full stop", "https://example.com.", "."],
    ["a comma", "https://example.com,", ","],
    ["a closing bracket", "(https://example.com)", ")"],
    ["a full stop and a bracket", "(https://example.com).", ")."],
  ])("leaves %s right after it outside the link", (_name, typed, after) => {
    const page = editing();
    page.type(`${typed} `);
    const before = typed.startsWith("(") ? ["("] : [];
    expect(pieces(page.last())).toEqual([
      ...before,
      ["https://example.com", "https://example.com"],
      `${after} `,
    ]);
  });

  it("keeps a bracket inside the address that the address opened", () => {
    const page = editing();
    page.type("https://en.example.org/wiki/Nest_(box) ");
    expect(pieces(page.last())).toEqual([
      ["https://en.example.org/wiki/Nest_(box)", "https://en.example.org/wiki/Nest_(box)"],
      " ",
    ]);
  });

  it("becomes a link on Enter, and the line breaks as Enter breaks it", () => {
    const page = editing();
    page.type("See https://example.com");
    page.press("Enter");
    const paragraph = page.view.state.doc.child(page.view.state.doc.childCount - 2);
    expect(pieces(paragraph)).toEqual(["See ", ["https://example.com", "https://example.com"]]);
    expect(page.last().textContent).toBe("");
    expect(page.cursor().parent).toBe(page.last());
  });

  it.each([
    ["a space", " "],
    ["Enter", "Enter"],
  ])("becomes a link right after a line break, on %s", (_name, key) => {
    const page = editing();
    page.type("Links:");
    const { view } = page;
    const lineBreak = view.state.schema.nodes.hardBreak!.create();
    view.dispatch(view.state.tr.replaceSelectionWith(lineBreak));
    page.type("https://example.com");
    if (key === "Enter") page.press("Enter");
    else page.type(key);
    const paragraph =
      key === "Enter" ? view.state.doc.child(view.state.doc.childCount - 2) : page.last();
    const linked: string[] = [];
    paragraph.forEach((child) => {
      if (child.marks.some((mark) => mark.type.name === "nidoLink")) linked.push(child.text ?? "");
    });
    expect(linked).toEqual(["https://example.com"]);
  });

  it("turns back into its text on Backspace right after, the space kept", () => {
    const page = editing();
    page.type("See https://example.com ");
    expect(page.press("Backspace")).toBe(true);
    expect(pieces(page.last())).toEqual(["See https://example.com "]);
    expect(page.cursor().parentOffset).toBe("See https://example.com ".length);
  });

  // The browser takes the letter then; the journeys press it there.
  it("once something else is typed, Backspace is left to take a letter", () => {
    const page = editing();
    page.type("See https://example.com a");
    expect(page.press("Backspace")).toBe(false);
  });

  it.each([
    ["an address without its kind or www.", "example.com"],
    ["a phone link, which the file reads as text", "tel:+4712345678"],
    ["a link that runs code", "javascript:alert(1)"],
    ["Markdown for a link", "[a](https://example.com)"],
    ["an address in angle brackets", "<https://example.com>"],
    ["www. and no name", "www."],
  ])("leaves %s as text", (_name, typed) => {
    const page = editing();
    page.type(`${typed} `);
    expect(pieces(page.last())).toEqual([`${typed} `]);
  });

  it("doesn't make a link in code", () => {
    const code = editing(undefined);
    code.type("```js ");
    code.type("https://example.com ");
    expect(code.last().type.name).toBe("nidoCode");
    expect(pieces(code.last())).toEqual(["https://example.com "]);
  });

  it("doesn't make a link in inline code", () => {
    const page = editing();
    page.type("`https://example.com`");
    page.type(" ");
    const linked: boolean[] = [];
    page.last().forEach((child) => {
      linked.push(child.marks.some((mark) => mark.type.name === "nidoLink"));
    });
    expect(page.last().textContent).toBe("https://example.com ");
    expect(linked).not.toContain(true);
  });

  it("sends Core the link with its address as its text", () => {
    const page = editing();
    const start = page.view.state.doc;
    page.type("See www.example.com. ");
    const sent = pageEditsSince(start, page.view.state.doc).flatMap((edit) => edit.blocks);
    expect(sent).toMatchObject([
      {
        kind: "new",
        data: {
          type: "paragraph",
          inline: [
            { type: "text", value: "See " },
            {
              type: "link",
              href: "http://www.example.com",
              children: [{ type: "text", value: "www.example.com" }],
            },
            { type: "text", value: ". " },
          ],
        },
      },
    ]);
  });
});

describe('"> [!note] " typed at the start of an empty block', () => {
  /** The callout the Page's last block is, as its kind and its blocks, or null. */
  const calloutOf = (node: ProseMirrorNode) => {
    if (node.type.name !== "callout") return null;
    const parts: string[] = [];
    node.forEach((child) => parts.push(`${child.type.name}:${child.textContent}`));
    return { kind: node.attrs.kind, parts };
  };

  it.each([
    ["note", "note"],
    ["tip", "tip"],
    ["important", "important"],
    ["warning", "warning"],
    ["caution", "caution"],
    ["NOTE", "note"],
    ["Warning", "warning"],
  ])('"> [!%s] " makes a %s callout, the cursor in its body', (typed, kind) => {
    const page = editing();
    page.type(`> [!${typed}] `);
    expect(calloutOf(page.last())).toEqual({ kind, parts: ["calloutTitle:", "paragraph:"] });
    expect(page.cursor().parent.type.name).toBe("paragraph");
    expect(page.cursor().node(-1).type.name).toBe("callout");
    page.type("Bring water.");
    expect(calloutOf(page.last())?.parts).toEqual(["calloutTitle:", "paragraph:Bring water."]);
  });

  it("leaves a kind Nido doesn't offer as text in the quote", () => {
    const page = editing();
    page.type("> [!danger] ");
    expect(made(page.view.state.doc)).toEqual(["blockquote>paragraph"]);
    expect(page.last().textContent).toBe("[!danger] ");
  });

  it("leaves it as text in a quote with words after the cursor", () => {
    const page = editing();
    page.type("> Bring water.");
    const start = page.cursor().start();
    page.view.dispatch(
      page.view.state.tr.setSelection(TextSelection.create(page.view.state.doc, start)),
    );
    page.type("[!note] ");
    expect(made(page.view.state.doc)).toEqual(["blockquote>paragraph"]);
    expect(page.last().textContent).toBe("[!note] Bring water.");
  });

  it("leaves it as text on a quote's second line", () => {
    const page = editing();
    page.type("> Bring water.");
    page.press("Enter");
    page.type("[!note] ");
    expect(made(page.view.state.doc)).toEqual(["blockquote>paragraph>paragraph"]);
    expect(page.last().lastChild?.textContent).toBe("[!note] ");
  });

  it("leaves it as text inside a callout, where a new one would sit inside it", () => {
    const callout = block("b0", { type: "callout", kind: "tip", title: [] }, [p("b0.0", "x")]);
    const shown = editing({ ...page(), text: "", blocks: [callout] }, "x");
    const { view } = shown;
    view.dispatch(view.state.tr.delete(view.state.selection.from, view.state.selection.from + 1));
    shown.type("> [!note] ");
    expect(view.state.doc.child(0).type.name).toBe("callout");
    expect(view.state.doc.child(0).lastChild?.type.name).toBe("blockquote");
    expect(view.state.doc.child(0).lastChild?.textContent).toBe("[!note] ");
  });

  it("Backspace right after puts the quote back with what was typed in it", () => {
    const page = editing();
    page.type("> [!note] ");
    expect(page.press("Backspace")).toBe(true);
    expect(made(page.view.state.doc)).toEqual(["blockquote>paragraph"]);
    expect(page.last().textContent).toBe("[!note] ");
    expect(page.cursor().parentOffset).toBe("[!note] ".length);
  });

  it("is sent as a new callout of that kind once its body is typed in", () => {
    const page = editing();
    const start = page.view.state.doc;
    page.type("> [!warning] ");
    page.type("Bridge out.");
    const edits = pageEditsSince(start, page.view.state.doc);
    const sentBlocks = edits.flatMap((edit) => edit.blocks);
    expect(sentBlocks.at(-1)).toMatchObject({
      kind: "new",
      data: { type: "callout", kind: "warning", title: [] },
    });
  });
});
