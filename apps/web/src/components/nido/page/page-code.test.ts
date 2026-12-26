import type { BlockData, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { colorRuns } from "../code-colors";
import { caretUnread, CodeView } from "./code-view";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { loadLanguages } from "./source-kinds";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
const block = (key: string, data: BlockData, children: PageBlock[] = []): PageBlock => ({
  key,
  id: null,
  range: noRange,
  byteRange: noRange,
  contentRange: noRange,
  data,
  children,
});
const p = (key: string, words: string) => block(key, { type: "paragraph", inline: [text(words)] });
const code = (key: string, words: string, lang: string | null = "ts") =>
  block(key, { type: "code", lang, text: words });
const item = (key: string, words: string, children: PageBlock[] = []) =>
  block(key, { type: "list-item", checked: null, inline: [text(words)] }, children);
const bullets = (key: string, items: PageBlock[]) =>
  block(key, { type: "list", ordered: false, start: null, marker: "-" }, items);
const html = (key: string, source: string) =>
  block(key, { type: "opaque", reason: "html", source, kind: { type: "html" }, text: source });
const table = (key: string) =>
  block(key, {
    type: "table",
    align: [null],
    editable: false,
    rows: [[[text("cell")]]],
  });

function page(blocks: PageBlock[]): PageDocument {
  return {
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
}

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.replaceChildren();
});

function editing(blocks: PageBlock[], withView = false) {
  editor = new Editor({
    extensions: [...pageExtensions(withView ? CodeView : undefined), PageTyping],
    content: pageDocumentToTiptap(page(blocks), links),
    enableInputRules: false,
    enablePasteRules: false,
  });
  const shown = editor;
  return {
    editor: shown,
    /** The position just after `needle`, or before it with `before`. */
    at(needle: string, before = false): number {
      let found: number | null = null;
      shown.state.doc.descendants((node, position) => {
        if (found !== null || !node.isText) return found === null;
        const index = (node.text ?? "").indexOf(needle);
        if (index >= 0) found = position + index + (before ? 0 : needle.length);
        return true;
      });
      if (found === null) throw new Error(`No "${needle}"`);
      return found;
    },
    /** Presses `key` ("Enter", "Shift-Tab" …) as a keystroke does, at `at`; true if the Page took it. */
    press(key: string, at?: number): boolean {
      if (at !== undefined) shown.commands.setTextSelection(at);
      const shiftKey = key.startsWith("Shift-");
      const event = new KeyboardEvent("keydown", { key: key.replace("Shift-", ""), shiftKey });
      return shown.view.someProp("handleKeyDown", (handle) => handle(shown.view, event)) === true;
    },
    type(words: string) {
      shown.view.dispatch(shown.state.tr.insertText(words));
    },
    /** The top-level blocks, as their type and text. */
    blocks: () => shown.state.doc.children.map((node) => [node.type.name, node.textContent]),
    /** The text of the block the cursor is in, and where in it the cursor is. */
    cursor() {
      const { $from } = shown.state.selection;
      return { text: $from.parent.textContent, offset: $from.parentOffset };
    },
  };
}

describe("code blocks in a Page", () => {
  it("take typing, and Enter and Shift+Enter start a new line in the code; undo takes it back", () => {
    const shown = editing([code("b0", "let a = 1;")]);
    shown.press("Enter", shown.at("1;"));
    shown.type("let b = 2;");
    shown.press("Shift-Enter");
    expect(shown.blocks()).toEqual([["nidoCode", "let a = 1;\nlet b = 2;\n"]]);
    shown.editor.commands.undo();
    expect(shown.blocks()).toEqual([["nidoCode", "let a = 1;"]]);
  });

  it("keep their language as they're typed in", () => {
    const shown = editing([code("b0", "x")]);
    shown.press("Enter", shown.at("x"));
    expect(shown.editor.state.doc.child(0).attrs.language).toBe("ts");
  });

  it("Tab indents at the cursor, Shift+Tab takes an indent from the start of its line", () => {
    const shown = editing([code("b0", "if (a) {\nb();\n}")]);
    expect(shown.press("Tab", shown.at("b();", true))).toBe(true);
    expect(shown.blocks()).toEqual([["nidoCode", "if (a) {\n  b();\n}"]]);
    expect(shown.press("Shift-Tab", shown.at("b()"))).toBe(true);
    expect(shown.blocks()).toEqual([["nidoCode", "if (a) {\nb();\n}"]]);
    // With no indent left, Shift+Tab changes nothing and keeps the focus in the Page.
    expect(shown.press("Shift-Tab")).toBe(true);
    expect(shown.blocks()).toEqual([["nidoCode", "if (a) {\nb();\n}"]]);
  });

  it("with several lines selected, Tab indents each and Shift+Tab outdents each; the same text stays selected", () => {
    const shown = editing([code("b0", "one();\ntwo();\n\tthree();\nfour();")]);
    const selected = () => {
      const { from, to } = shown.editor.state.selection;
      return shown.editor.state.doc.textBetween(from, to);
    };
    // From inside "one();" to the start of "four();", which isn't touched.
    shown.editor.commands.setTextSelection({
      from: shown.at("o", true) + 1,
      to: shown.at("four", true),
    });
    expect(selected()).toBe("ne();\ntwo();\n\tthree();\n");
    expect(shown.press("Tab")).toBe(true);
    expect(shown.blocks()).toEqual([["nidoCode", "  one();\n  two();\n  \tthree();\nfour();"]]);
    expect(selected()).toBe("ne();\n  two();\n  \tthree();\n");
    expect(shown.press("Shift-Tab")).toBe(true);
    expect(shown.press("Shift-Tab")).toBe(true);
    expect(shown.blocks()).toEqual([["nidoCode", "one();\ntwo();\nthree();\nfour();"]]);
    expect(selected()).toBe("ne();\ntwo();\nthree();\n");
    shown.editor.commands.undo();
    expect(shown.blocks()).toEqual([["nidoCode", "one();\ntwo();\n\tthree();\nfour();"]]);
  });

  it("with a whole line and its line ending selected, Tab and Shift+Tab indent and outdent that line", () => {
    const shown = editing([code("b0", "one();\ntwo();\nthree();")]);
    const selected = () => {
      const { from, to } = shown.editor.state.selection;
      return shown.editor.state.doc.textBetween(from, to);
    };
    // As the cursor at the start of "two();" and Shift+ArrowDown select it.
    shown.editor.commands.setTextSelection({
      from: shown.at("two", true),
      to: shown.at("three", true),
    });
    expect(selected()).toBe("two();\n");
    expect(shown.press("Tab")).toBe(true);
    expect(shown.blocks()).toEqual([["nidoCode", "one();\n  two();\nthree();"]]);
    expect(selected()).toBe("two();\n");
    expect(shown.press("Shift-Tab")).toBe(true);
    expect(shown.blocks()).toEqual([["nidoCode", "one();\ntwo();\nthree();"]]);
  });

  it("Shift+Tab on an empty first line takes nothing from the line below", () => {
    const shown = editing([code("b0", "\n  b();")]);
    expect(shown.press("Shift-Tab", shown.at("\n", true))).toBe(true);
    expect(shown.blocks()).toEqual([["nidoCode", "\n  b();"]]);
  });

  it("in a list item take typing, Enter and Tab as code, and the item stays where it is", () => {
    const shown = editing([bullets("b0", [item("b0.0", "first", [code("b0.0.0", "x")])])]);
    shown.press("Enter", shown.at("x"));
    shown.press("Tab");
    shown.type("y");
    const list = shown.editor.state.doc.child(0);
    expect(list.childCount).toBe(1);
    expect(list.child(0).child(1).textContent).toBe("x\n  y");
  });

  describe("Backspace and Delete beside code move no text between it and the block beside it", () => {
    const blocks = () => [p("b0", "above"), code("b1", "code"), p("b2", "below")];

    it("Backspace at the start of the block below: the cursor goes to the end of the code", () => {
      const shown = editing(blocks());
      expect(shown.press("Backspace", shown.at("below", true))).toBe(true);
      expect(shown.blocks().map(([, words]) => words)).toEqual(["above", "code", "below"]);
      expect(shown.cursor()).toEqual({ text: "code", offset: 4 });
    });

    it("Backspace at the start of the code: the cursor goes to the end of the block above", () => {
      const shown = editing(blocks());
      shown.press("Backspace", shown.at("code", true));
      expect(shown.blocks().map(([, words]) => words)).toEqual(["above", "code", "below"]);
      expect(shown.cursor()).toEqual({ text: "above", offset: 5 });
    });

    it("Delete at the end of the block above: the cursor goes to the start of the code", () => {
      const shown = editing(blocks());
      shown.press("Delete", shown.at("above"));
      expect(shown.cursor()).toEqual({ text: "code", offset: 0 });
      shown.press("Delete", shown.at("code"));
      expect(shown.cursor()).toEqual({ text: "below", offset: 0 });
      expect(shown.blocks().map(([, words]) => words)).toEqual(["above", "code", "below"]);
    });

    it("beside a list or a quote, the cursor goes into its last or first block", () => {
      const quote = block("b2", { type: "quote" }, [p("b2.0", "quoted")]);
      const shown = editing([
        bullets("b0", [item("b0.0", "first", [code("b0.0.0", "in item")])]),
        code("b1", "code"),
        quote,
      ]);
      const before = shown.editor.state.doc;
      shown.press("Backspace", shown.at("code", true));
      expect(shown.cursor()).toEqual({ text: "in item", offset: 7 });
      shown.press("Delete", shown.at("code"));
      expect(shown.cursor()).toEqual({ text: "quoted", offset: 0 });
      shown.press("Delete", shown.at("in item"));
      expect(shown.cursor()).toEqual({ text: "code", offset: 0 });
      expect(shown.editor.state.doc.eq(before)).toBe(true);
    });

    it("Delete at the end of a quote's last paragraph, right above code: the cursor goes to the code", () => {
      const shown = editing([
        block("b0", { type: "quote" }, [p("b0.0", "quoted")]),
        code("b1", "code"),
      ]);
      shown.press("Delete", shown.at("quoted"));
      expect(shown.cursor()).toEqual({ text: "code", offset: 0 });
      expect(shown.blocks()).toEqual([
        ["blockquote", "quoted"],
        ["nidoCode", "code"],
      ]);
    });

    it("an empty paragraph beside the code goes, and undo brings it back", () => {
      const shown = editing([code("b0", "code"), p("b1", "below")]);
      shown.press("Enter", shown.at("below", true));
      shown.editor.view.dispatch(closeHistory(shown.editor.state.tr));
      const before = shown.editor.state.doc;
      shown.editor.commands.setTextSelection(before.child(0).nodeSize + 1);
      expect(shown.cursor().text).toBe("");
      shown.press("Backspace");
      expect(shown.blocks()).toEqual([
        ["nidoCode", "code"],
        ["paragraph", "below"],
      ]);
      expect(shown.cursor()).toEqual({ text: "code", offset: 4 });
      shown.editor.commands.undo();
      expect(shown.editor.state.doc.eq(before)).toBe(true);
    });
  });

  it("ArrowDown on the last line of code that ends the Page leaves it for a new paragraph; ArrowUp on its first line, at the Page's top, too", () => {
    const shown = editing([code("b0", "one\ntwo")]);
    expect(shown.press("ArrowDown", shown.at("one"))).toBe(false);
    expect(shown.press("ArrowDown", shown.at("two"))).toBe(true);
    shown.type("after");
    expect(shown.press("ArrowUp", shown.at("one", true))).toBe(true);
    shown.type("before");
    expect(shown.blocks()).toEqual([
      ["paragraph", "before"],
      ["nidoCode", "one\ntwo"],
      ["paragraph", "after"],
    ]);
    // With a block below, the arrow is left to the browser.
    expect(shown.press("ArrowDown", shown.at("two"))).toBe(false);
  });

  it("the first Backspace at the start of code right below a table selects the table", () => {
    const shown = editing([table("b0"), code("b1", "code")]);
    shown.press("Backspace", shown.at("code", true));
    const { selection } = shown.editor.state;
    expect(selection instanceof NodeSelection && selection.node.type.name).toBe("table");
  });
});

describe("blocks shown as their source in a Page", () => {
  it("take typing as plain source, and Enter starts a new line in it; undo takes it back", () => {
    const shown = editing([html("b0", "<details>\n</details>")]);
    shown.press("Enter", shown.at("<details>"));
    shown.type("  <summary>Door code</summary>");
    expect(shown.blocks()).toEqual([
      ["opaque", "<details>\n  <summary>Door code</summary>\n</details>"],
    ]);
    shown.editor.commands.undo();
    expect(shown.blocks()).toEqual([["opaque", "<details>\n</details>"]]);
  });

  it("Tab indents at the cursor, as in code", () => {
    const shown = editing([html("b0", "<p>\nhi\n</p>")]);
    expect(shown.press("Tab", shown.at("hi", true))).toBe(true);
    expect(shown.blocks()).toEqual([["opaque", "<p>\n  hi\n</p>"]]);
  });

  it("take no marks", () => {
    const shown = editing([html("b0", "<b>x</b>")]);
    shown.editor.commands.setTextSelection({ from: 1, to: 4 });
    shown.editor.commands.toggleBold();
    expect(shown.editor.state.doc.child(0).firstChild?.marks).toEqual([]);
  });

  it("Backspace below one moves the cursor into it, and joins no text", () => {
    const shown = editing([html("b0", "<hr>"), p("b1", "below")]);
    expect(shown.press("Backspace", shown.at("below", true))).toBe(true);
    expect(shown.blocks()).toEqual([
      ["opaque", "<hr>"],
      ["paragraph", "below"],
    ]);
    expect(shown.cursor()).toEqual({ text: "<hr>", offset: 4 });
  });

  it("a selection reaching into one takes only the text selected, not the whole block", () => {
    const shown = editing([p("b0", "above"), html("b1", "<hr>\n<br>")]);
    shown.editor.commands.setTextSelection({ from: shown.at("ab"), to: shown.at("<hr>") });
    shown.editor.commands.deleteSelection();
    expect(shown.editor.state.doc.textContent).toBe("ab\n<br>");
  });

  it("show no caption, and a label with their kind that takes no caret", () => {
    const shown = editing([html("b0", "<hr>")], true);
    const dom = shown.editor.view.dom;
    expect(dom.textContent).not.toContain("Shown as source");
    const label = dom.querySelector(".nido-source-kind");
    expect(label?.textContent).toBe("HTML");
    expect(label?.getAttribute("contenteditable")).toBe("false");
    // HTML can't change kind: no picker.
    expect(label?.hasAttribute("data-pick")).toBe(false);
    expect(label?.hasAttribute("tabindex")).toBe(false);
  });

  it("a closed fence's label opens the picker", () => {
    const math = block("b0", {
      type: "opaque",
      reason: "unsupported-syntax",
      source: ":::{math}\nx\n:::",
      kind: { type: "fence", name: "math" },
      text: "x",
    });
    const label = editing([math], true).editor.view.dom.querySelector(".nido-source-kind");
    expect(label?.textContent).toBe("Math");
    expect(label?.hasAttribute("data-pick")).toBe(true);
    expect(label?.getAttribute("aria-haspopup")).toBe("listbox");
    expect(label?.getAttribute("aria-expanded")).toBe("false");
    expect(label?.getAttribute("role")).toBe("button");
    expect(label?.getAttribute("tabindex")).toBe("0");
  });
});

describe("a label that opens the picker, on a Page that can't be edited", () => {
  const math = block("b0", {
    type: "opaque",
    reason: "unsupported-syntax",
    source: ":::{math}\nx\n:::",
    kind: { type: "fence", name: "math" },
    text: "x",
  });

  it("is no button and no Tab stop, and becomes one where the Page can be edited, drawn in place", () => {
    const { editor } = editing([math, code("b1", "y")], true);
    editor.setEditable(false);
    const labels = () => [...editor.view.dom.querySelectorAll(".nido-source-kind")];
    const [fence, language] = labels();
    for (const label of labels()) {
      expect(label.hasAttribute("role")).toBe(false);
      expect(label.hasAttribute("tabindex")).toBe(false);
      expect(label.hasAttribute("aria-haspopup")).toBe(false);
      expect(label.hasAttribute("aria-expanded")).toBe(false);
    }
    editor.setEditable(true);
    expect(labels()).toEqual([fence, language]);
    for (const label of labels()) {
      expect(label.getAttribute("role")).toBe("button");
      expect(label.getAttribute("tabindex")).toBe("0");
    }
  });
});

describe("a code block's label", () => {
  beforeAll(async () => {
    await loadLanguages();
  });
  const labelOf = (lang: string | null) =>
    editing([code("b0", "x", lang)], true).editor.view.dom.querySelector(
      "[data-nido-code] .nido-source-kind",
    );

  it("names its language, at the block's top left, and opens the picker", () => {
    const label = labelOf("ts");
    expect(label?.textContent).toBe("TypeScript");
    expect(label?.getAttribute("contenteditable")).toBe("false");
    expect(label?.hasAttribute("data-pick")).toBe(true);
    expect(label?.getAttribute("aria-haspopup")).toBe("listbox");
    expect(label?.getAttribute("aria-expanded")).toBe("false");
    expect(label?.getAttribute("role")).toBe("button");
    expect(label?.getAttribute("tabindex")).toBe("0");
  });

  it("names its language as written until the languages load, then by its name", async () => {
    vi.resetModules();
    const fresh = {
      ...(await import("./code-view")),
      ...(await import("./page-schema")),
      ...(await import("./source-kinds")),
    };
    editor = new Editor({
      extensions: [...fresh.pageExtensions(fresh.CodeView), PageTyping],
      content: pageDocumentToTiptap(page([code("b0", "x", "ts")]), links),
    });
    const label = () => editor?.view.dom.querySelector("[data-nido-code] .nido-source-kind");
    expect(label()?.textContent).toBe("ts");
    await fresh.loadLanguages();
    expect(label()?.textContent).toBe("TypeScript");
    // Named in place: the block isn't drawn anew.
    expect(editor.state.doc.textContent).toBe("x");
    vi.resetModules();
  });

  it("says Plain text with no language, and shows one it doesn't know as written", () => {
    expect(labelOf(null)?.textContent).toBe("Plain text");
    expect(labelOf("made-up")?.textContent).toBe("made-up");
  });

  it("takes no part of the code's text", () => {
    const shown = editing([code("b0", "let a = 1;")], true);
    expect(shown.editor.state.doc.textContent).toBe("let a = 1;");
    expect(shown.editor.view.dom.querySelector("code")?.textContent).toBe("let a = 1;");
  });
});

describe("quotes in a Page", () => {
  const quoted = () => [block("b0", { type: "quote" }, [p("b0.0", "quoted")]), p("b1", "after")];

  it("take typing, and Enter starts a new paragraph in the quote", () => {
    const shown = editing(quoted());
    shown.press("Enter", shown.at("quoted"));
    shown.type("more");
    const quote = shown.editor.state.doc.child(0);
    expect(quote.type.name).toBe("blockquote");
    expect(quote.children.map((node) => node.textContent)).toEqual(["quoted", "more"]);
  });

  it("Enter on an empty last paragraph leaves the quote", () => {
    const shown = editing(quoted());
    shown.press("Enter", shown.at("quoted"));
    shown.press("Enter");
    shown.type("out");
    expect(shown.blocks()).toEqual([
      ["blockquote", "quoted"],
      ["paragraph", "out"],
      ["paragraph", "after"],
    ]);
  });

  it("Backspace at the start of a quote takes its paragraph out of it", () => {
    const shown = editing(quoted());
    shown.press("Backspace", shown.at("quoted", true));
    expect(shown.blocks()).toEqual([
      ["paragraph", "quoted"],
      ["paragraph", "after"],
    ]);
  });
});

describe("code colors", () => {
  /** The colored words in the Page, each as its text and its class. */
  const coloredWords = (shown: ReturnType<typeof editing>) =>
    [...shown.editor.view.dom.querySelectorAll("span[class^='nido-syntax-']")].map((span) => [
      span.textContent,
      span.className,
    ]);

  it("colorRuns maps tokens to classes by offset and rejects a length mismatch", () => {
    const lines = [
      [{ content: "let", color: "var(--syntax-keyword)" }, { content: " a" }],
      [{ content: "\t" }, { content: "'b'", color: "var(--syntax-string)" }],
    ];
    expect(colorRuns(lines, "let a\n\t'b'")).toEqual([
      { from: 0, to: 3, className: "nido-syntax-keyword" },
      { from: 7, to: 10, className: "nido-syntax-string" },
    ]);
    // The extra character makes the code longer than the tokenized lines.
    expect(colorRuns(lines, "let ab\n\t'b'")).toEqual([]);
  });

  it("caretUnread tells a cursor the browser moved, before the editor reads it, from the editor's own", () => {
    const shown = editing([code("b0", "const a = 1;")]);
    const view = shown.editor.view;
    document.body.append(view.dom);
    view.focus();
    shown.editor.commands.setTextSelection(shown.at("const"));
    expect(caretUnread(view)).toBe(false);
    // A browser here reads a moved selection at once, so the one not read yet stands in for it.
    const walker = document.createTreeWalker(view.dom, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();
    while (text !== null && !text.textContent!.includes("1;")) text = walker.nextNode();
    const offset = text!.textContent!.indexOf("1;");
    const moved = { anchorNode: text, anchorOffset: offset, focusNode: text, focusOffset: offset };
    expect(caretUnread(view, moved)).toBe(true);
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, shown.at("1;", true))),
    );
    expect(caretUnread(view, moved)).toBe(false);
  });

  it("color code blocks next to each other, each keeping its own colors", async () => {
    const shown = editing([code("b0", "const a = 1;"), code("b1", "let b = 2;")], true);
    document.body.append(shown.editor.view.dom);
    const blocksColored = () =>
      [...shown.editor.view.dom.querySelectorAll("pre.nido-code-block")].filter(
        (pre) => pre.querySelector("span[class^='nido-syntax-']") !== null,
      ).length;
    await expect.poll(blocksColored, { timeout: 10_000 }).toBe(2);
    shown.press("Enter", shown.at("2;"));
    shown.type("let c = 'z';");
    await expect
      .poll(() => coloredWords(shown), { timeout: 10_000 })
      .toContainEqual(["'z'", "nido-syntax-string"]);
    expect(coloredWords(shown)).toContainEqual(["const", "nido-syntax-keyword"]);
    expect(blocksColored()).toBe(2);
  });

  it("keeps the same syntax classes when switching to dark mode without dispatching a transaction", async () => {
    const shown = editing([code("b0", "const a = 1;")], true);
    document.body.append(shown.editor.view.dom);
    await expect
      .poll(() => coloredWords(shown), { timeout: 10_000 })
      .toContainEqual(["const", "nido-syntax-keyword"]);
    const light = coloredWords(shown);
    const dispatch = vi.spyOn(shown.editor.view, "dispatch");
    document.documentElement.classList.add("dark");
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      // The classes read `--syntax-*` variables, which the theme sets.
      expect(coloredWords(shown)).toEqual(light);
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("color the code as it was read, and again once it's typed in, keeping a tab as typed", async () => {
    const shown = editing([code("b0", "const a = 1;")], true);
    document.body.append(shown.editor.view.dom);
    const pre = () => shown.editor.view.dom.querySelector("pre.nido-code-block");
    await expect
      .poll(() => pre()?.querySelector("span[class^='nido-syntax-']"), { timeout: 10_000 })
      .not.toBeNull();
    expect(pre()?.textContent).toBe("const a = 1;");
    expect(pre()?.getAttribute("spellcheck")).toBe("false");
    shown.press("Enter", shown.at("1;"));
    shown.type("\tlet b = 'x';");
    expect(pre()?.textContent).toBe("const a = 1;\n\tlet b = 'x';");
    // The tab stays one character, so the colors after it land on the right words.
    await expect
      .poll(() => coloredWords(shown), { timeout: 10_000 })
      .toContainEqual(["'x'", "nido-syntax-string"]);
    expect(coloredWords(shown)).toContainEqual(["let", "nido-syntax-keyword"]);
    expect(pre()?.textContent).toBe("const a = 1;\n\tlet b = 'x';");
  });

  it("color a language only Shiki has once Shiki loads, with the same classes", async () => {
    const shown = editing([code("b0", "model User {\n  id Int @id\n}", "prisma")], true);
    document.body.append(shown.editor.view.dom);
    await expect
      .poll(() => coloredWords(shown), { timeout: 30_000 })
      .toContainEqual(["model", "nido-syntax-keyword"]);
  });

  it("leave a language neither CodeMirror nor Shiki knows plain, under its own label", async () => {
    const shown = editing([code("b0", "x = 1", "klingon"), code("b1", "const a = 1;")], true);
    document.body.append(shown.editor.view.dom);
    // The TypeScript block shows coloring has run.
    await expect
      .poll(() => coloredWords(shown), { timeout: 10_000 })
      .toContainEqual(["const", "nido-syntax-keyword"]);
    const klingon = shown.editor.view.dom.querySelector("[data-nido-code]");
    expect(klingon?.querySelector("span[class^='nido-syntax-']")).toBeNull();
    expect(klingon?.querySelector("pre")?.textContent).toBe("x = 1");
    expect(klingon?.querySelector(".nido-source-kind")?.textContent).toBe("klingon");
  });

  it("color every one of many blocks in a language only Shiki has", async () => {
    const blocks = Array.from({ length: 200 }, (_, index) =>
      code(`b${index}`, `model M${index} {\n  id Int @id\n}`, "prisma"),
    );
    const shown = editing(blocks, true);
    document.body.append(shown.editor.view.dom);
    const coloredBlocks = () =>
      [...shown.editor.view.dom.querySelectorAll("pre.nido-code-block")].filter(
        (pre) => pre.querySelector(".nido-syntax-keyword") !== null,
      ).length;
    await expect.poll(coloredBlocks, { timeout: 30_000 }).toBe(200);
  });
});
