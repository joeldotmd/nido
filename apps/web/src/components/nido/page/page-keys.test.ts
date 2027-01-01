import type { PageBlock, PageDocument } from "@nido/core/content-contract";
import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMMAND_SHORTCUTS } from "../keyboard-shortcuts";
import { isShowHiddenShortcut, isTyping } from "../use-show-hidden";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageEditsSince } from "./page-edits";
import { LINK_BOX_EVENT, MOVE_TO_EVENT, PageKeys } from "./page-keys";
import { relabel, renameKeys, startOf } from "./page-save";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";

const text = (value: string): JSONContent => ({ type: "text", text: value });
const paragraph = (words: string): JSONContent => ({ type: "paragraph", content: [text(words)] });

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

const shownPage: JSONContent = {
  type: "doc",
  content: [
    paragraph("Words here"),
    { type: "heading", attrs: { level: 2 }, content: [text("Title")] },
    { type: "blockquote", content: [paragraph("Quoted")] },
    { type: "nidoCode", content: [text("code")] },
  ],
};

/** The right Alt key, AltGr on keyboards that have one, goes down or up. */
const rightAlt = (type: "keydown" | "keyup") =>
  window.dispatchEvent(new KeyboardEvent(type, { code: "AltRight", key: "AltGraph" }));

/**
 * A Page with a paragraph, a heading, a quote and a code block, open for typing; or `content`.
 */
function editing(content: JSONContent = shownPage) {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [...pageExtensions(), PageTyping, PageKeys],
    content,
    enableInputRules: false,
    enablePasteRules: false,
  });
  const shown = editor;
  return {
    shown,
    /** Puts the cursor in `needle`, or selects it whole with `whole`. */
    select(needle: string, whole = false) {
      let from = -1;
      shown.state.doc.descendants((node, position) => {
        const index = node.isText ? (node.text ?? "").indexOf(needle) : -1;
        if (from < 0 && index >= 0) from = position + index;
        return from < 0;
      });
      if (from < 0) throw new Error(`No "${needle}"`);
      const to = whole ? from + needle.length : from;
      shown.view.dispatch(
        shown.state.tr.setSelection(TextSelection.create(shown.state.doc, from, to)),
      );
    },
    /** Presses a key in the Page; true if the Page took it, so the browser does nothing. */
    press(init: KeyboardEventInit) {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      shown.view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    },
    /** The top-level blocks' types, a heading with its level. */
    blocks() {
      const types: string[] = [];
      shown.state.doc.forEach((node) =>
        types.push(node.type.name === "heading" ? `h${String(node.attrs.level)}` : node.type.name),
      );
      return types;
    },
    /** The marks on the first letter of `needle`. */
    marks(needle: string) {
      let found: string[] | null = null;
      shown.state.doc.descendants((node) => {
        if (found === null && node.isText && (node.text ?? "").includes(needle)) {
          found = node.marks.map((mark) => mark.type.name);
        }
        return found === null;
      });
      return found;
    },
  };
}

describe("Ctrl/⌘+K", () => {
  it("asks for the Link box by physical key, and takes the key even in code", () => {
    const page = editing();
    const asked = vi.fn();
    page.shown.view.dom.addEventListener(LINK_BOX_EVENT, asked);
    page.select("Words", true);
    // Dvorak types "t" on the key a US keyboard labels K.
    expect(page.press({ code: "KeyK", key: "t", ctrlKey: true })).toBe(true);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(page.press({ code: "KeyK", key: "k", ctrlKey: true, shiftKey: true })).toBe(false);
    expect(page.press({ code: "KeyK", key: "k", ctrlKey: true, altKey: true })).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe("a Page's formatting keys", () => {
  it("Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+Shift+S and Ctrl+E make the selection bold, italic, underlined, struck through and code, and take it back", () => {
    const page = editing();
    const keys: [string, KeyboardEventInit][] = [
      ["bold", { code: "KeyB", key: "b", ctrlKey: true }],
      ["italic", { code: "KeyI", key: "i", ctrlKey: true }],
      ["underline", { code: "KeyU", key: "u", ctrlKey: true }],
      ["strike", { code: "KeyS", key: "S", ctrlKey: true, shiftKey: true }],
      ["code", { code: "KeyE", key: "e", ctrlKey: true }],
    ];
    for (const [mark, key] of keys) {
      page.select("Words", true);
      expect(page.press(key)).toBe(true);
      expect(page.marks("Words")).toEqual([mark]);
      expect(page.press(key)).toBe(true);
      expect(page.marks("Words")).toEqual([]);
    }
  });

  it("follow the physical key, whatever the layout types on it", () => {
    const page = editing();
    page.select("Words", true);
    // A Dvorak keyboard types x on the key a US keyboard labels B.
    expect(page.press({ code: "KeyB", key: "x", ctrlKey: true })).toBe(true);
    expect(page.marks("Words")).toEqual(["bold"]);
  });
});

describe("a Page's block keys", () => {
  it("Ctrl+Alt+1 to 6 make a heading of that level, Ctrl+Alt+0 text again", () => {
    const page = editing();
    for (const level of [1, 2, 3, 4, 5, 6]) {
      page.select("Words");
      expect(page.press({ code: `Digit${String(level)}`, ctrlKey: true, altKey: true })).toBe(true);
      expect(page.blocks()[0]).toBe(`h${String(level)}`);
    }
    // On an AZERTY keyboard the key a US keyboard labels 0 types à.
    expect(page.press({ code: "Digit0", key: "à", ctrlKey: true, altKey: true })).toBe(true);
    expect(page.blocks()[0]).toBe("paragraph");
  });

  it("Ctrl+Shift+7, 8 and 9 make a numbered, bulleted and to-do list, and take it away again", () => {
    const page = editing();
    const lists: [string, string][] = [
      ["Digit7", "orderedList"],
      ["Digit8", "bulletList"],
      ["Digit9", "bulletList"],
    ];
    for (const [code, list] of lists) {
      page.select("Words");
      expect(page.press({ code, ctrlKey: true, shiftKey: true })).toBe(true);
      expect(page.blocks()[0]).toBe(list);
      expect(page.press({ code, ctrlKey: true, shiftKey: true })).toBe(true);
      expect(page.blocks()[0]).toBe("paragraph");
    }
  });

  it("Ctrl+Shift+. makes a quote and Ctrl+Alt+C a code block, and take them away again", () => {
    const page = editing();
    page.select("Words");
    const quote = { code: "Period", key: ">", ctrlKey: true, shiftKey: true };
    expect(page.press(quote)).toBe(true);
    expect(page.blocks()[0]).toBe("blockquote");
    expect(page.press(quote)).toBe(true);
    expect(page.blocks()[0]).toBe("paragraph");

    const codeBlock = { code: "KeyC", key: "c", ctrlKey: true, altKey: true };
    expect(page.press(codeBlock)).toBe(true);
    expect(page.blocks()[0]).toBe("nidoCode");
    expect(page.shown.state.doc.firstChild?.textContent).toBe("Words here");
    expect(page.press(codeBlock)).toBe(true);
    expect(page.blocks()[0]).toBe("paragraph");
  });

  it("the right Alt key (AltGr) fires none of them, so the character it types comes through", () => {
    const page = editing();
    const before = page.shown.state.doc;
    page.select("Words");
    // Windows reports AltGr as Ctrl+Alt: AltGr+2 types ² and AltGr+C types ć on some keyboards.
    rightAlt("keydown");
    for (const [code, key] of [
      ["Digit2", "²"],
      ["Digit0", "}"],
      ["KeyC", "ć"],
    ]) {
      const altGr = { code, key, ctrlKey: true, altKey: true, modifierAltGraph: true };
      expect(page.press(altGr)).toBe(false);
    }
    rightAlt("keyup");
    expect(page.shown.state.doc.eq(before)).toBe(true);
  });

  it("Ctrl and the left Alt key fire them, also where the browser says AltGraph is down", () => {
    const page = editing();
    page.select("Words");
    const heading = { code: "Digit2", key: "2", ctrlKey: true, altKey: true };
    expect(page.press({ ...heading, modifierAltGraph: true })).toBe(true);
    expect(page.blocks()[0]).toBe("h2");
  });

  it("Ctrl+Shift+B does nothing", () => {
    const page = editing();
    const before = page.shown.state.doc;
    page.select("Words", true);
    page.press({ code: "KeyB", key: "B", ctrlKey: true, shiftKey: true });
    expect(page.shown.state.doc.eq(before)).toBe(true);
  });
});

describe("Tab outside a list", () => {
  it("indents inside a code block, and moves the focus out of a paragraph, a heading or a quote", () => {
    const page = editing();
    page.select("code");
    expect(page.press({ code: "Tab", key: "Tab" })).toBe(true);
    expect(page.shown.state.doc.lastChild?.textContent).toBe("  code");
    for (const needle of ["Words", "Title", "Quoted"]) {
      page.select(needle);
      expect(page.press({ code: "Tab", key: "Tab" })).toBe(false);
    }
  });
});

describe("a Page's keys and the others", () => {
  type Key = { code: string; modifiers: readonly string[] };
  const named = (key: Key) => `${[...key.modifiers].sort().join("+")}+${key.code}`;

  it("keeps command shortcuts unique and reserves the editor’s undo and redo shortcuts for Undo and Redo", () => {
    // ⌘ on macOS and Ctrl elsewhere: both stand for Ctrl, as on Windows and Linux.
    const onWindows = (key: Key) =>
      named({
        ...key,
        modifiers: key.modifiers.map((used) => (used === "control" ? "primary" : used)),
      });
    const taken = Object.entries(COMMAND_SHORTCUTS).flatMap(([command, keys]) =>
      keys.map((key: Key) => ({ command, key: onWindows(key) })),
    );
    const editorKeys = [
      // Undo and redo.
      { code: "KeyZ", modifiers: ["primary"] },
      { code: "KeyZ", modifiers: ["primary", "shift"] },
      { code: "KeyY", modifiers: ["primary"] },
    ].map(onWindows);
    for (const { command, key } of taken) {
      expect(taken.filter((other) => other.key === key).map((other) => other.command)).toEqual([
        command,
      ]);
      // `undo/undo-keys.ts` leaves these shortcuts to the editor while focus is in the text.
      if (command === "changes.undo" || command === "changes.redo") continue;
      expect(editorKeys).not.toContain(key);
    }
  });

  it("⌘⇧. on macOS makes a quote in the Page, and shows hidden items only outside it", () => {
    const page = editing();
    const quote = new KeyboardEvent("keydown", { code: "Period", metaKey: true, shiftKey: true });
    expect(isShowHiddenShortcut(quote, true)).toBe(true);
    expect(isTyping(page.shown.view.dom)).toBe(true);
  });
});

describe("a block key keeps the block's ID", () => {
  const noRange = { start: 0, end: 0 };
  const p = (key: string, id: string, words: string): PageBlock => ({
    key,
    id,
    range: noRange,
    byteRange: noRange,
    contentRange: noRange,
    data: { type: "paragraph", inline: [{ type: "text", value: words, range: noRange }] },
    children: [],
  });
  const document_: PageDocument = {
    schema: "nido.page-document.v1",
    pageId: "keys-page",
    revision: "r0",
    text: "<!-- nido:block-id=intro -->\nIntro\n\n<!-- nido:block-id=next -->\nNext\n",
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks: [p("b0", "intro", "Intro"), p("b1", "next", "Next")],
  };
  const links: PageLinks = {
    item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
    raw: (path) => `/raw/${path}`,
  };

  /** The start blocks a save would send the Page's blocks as continuing. */
  function continued(edits: unknown): string[] {
    const found: string[] = [];
    const walk = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === "object" && value !== null) {
        for (const [name, inner] of Object.entries(value)) {
          if (name === "continues" && typeof inner === "string") found.push(inner);
          else walk(inner);
        }
      }
    };
    walk(edits);
    return found.sort();
  }

  const keys: [string, KeyboardEventInit][] = [
    ["a bulleted list", { code: "Digit8", ctrlKey: true, shiftKey: true }],
    ["a numbered list", { code: "Digit7", ctrlKey: true, shiftKey: true }],
    ["a to-do", { code: "Digit9", ctrlKey: true, shiftKey: true }],
    ["a heading", { code: "Digit1", ctrlKey: true, altKey: true }],
    ["a code block", { code: "KeyC", ctrlKey: true, altKey: true }],
  ];
  const back = (key: KeyboardEventInit): KeyboardEventInit =>
    key.code === "Digit1" ? { code: "Digit0", ctrlKey: true, altKey: true } : key;

  for (const [made, key] of keys) {
    it(`made ${made} and back, of one paragraph and of two`, () => {
      const page = editing(pageDocumentToTiptap(document_, links));
      const start = page.shown.state.doc;
      page.select("Intro");
      expect(page.press(key)).toBe(true);
      expect(continued(pageEditsSince(start, page.shown.state.doc))).toEqual(["b0"]);
      expect(page.press(back(key))).toBe(true);
      expect(pageEditsSince(start, page.shown.state.doc)).toEqual([]);

      const { from } = TextSelection.atStart(page.shown.state.doc);
      const to = TextSelection.atEnd(page.shown.state.doc).to;
      page.shown.view.dispatch(
        page.shown.state.tr.setSelection(TextSelection.create(page.shown.state.doc, from, to)),
      );
      expect(page.press(key)).toBe(true);
      expect(continued(pageEditsSince(start, page.shown.state.doc))).toEqual(["b0", "b1"]);
      expect(page.press(back(key))).toBe(true);
      expect(pageEditsSince(start, page.shown.state.doc)).toEqual([]);
    });
  }

  it("a list with an ID made paragraphs gives its ID to the first, whose item had none", () => {
    const item = (key: string, id: string | null, words: string): PageBlock => ({
      ...p(key, "", words),
      id,
      data: {
        type: "list-item",
        checked: null,
        inline: [{ type: "text", value: words, range: noRange }],
      },
    });
    const listed: PageDocument = {
      ...document_,
      text: "<!-- nido:block-id=list -->\n- one\n  <!-- nido:block-id=two -->\n- two\n",
      blocks: [
        {
          ...p("b0", "list", ""),
          data: { type: "list", ordered: false, start: null, marker: "-" },
          children: [item("b0.0", null, "one"), item("b0.1", "two", "two")],
        },
      ],
    };
    const page = editing(pageDocumentToTiptap(listed, links));
    const start = page.shown.state.doc;
    const { from } = TextSelection.atStart(start);
    const { to } = TextSelection.atEnd(start);
    page.shown.view.dispatch(
      page.shown.state.tr.setSelection(TextSelection.create(start, from, to)),
    );
    expect(page.press({ code: "Digit8", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(page.blocks()).toEqual(["paragraph", "paragraph"]);
    expect(continued(pageEditsSince(start, page.shown.state.doc))).toEqual(["b0", "b0.1"]);
  });

  /** The type of each new block a save sends, by the start block it continues. */
  function continuedAs(edits: unknown): Record<string, string> {
    const found: Record<string, string> = {};
    const walk = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === "object" && value !== null) {
        const { continues, data } = Object.fromEntries(Object.entries(value));
        if (typeof continues === "string" && typeof data === "object" && data !== null) {
          const { type } = Object.fromEntries(Object.entries(data));
          if (typeof type === "string") found[continues] = type;
        }
        Object.values(value).forEach(walk);
      }
    };
    walk(edits);
    return found;
  }

  for (const [made, code] of [
    ["a bulleted list", "Digit8"],
    ["a numbered list", "Digit7"],
    ["a to-do", "Digit9"],
  ]) {
    it(`a heading or code block made ${made} gives its ID to the list, not its first item`, () => {
      const heading: PageDocument = {
        ...document_,
        text: "<!-- nido:block-id=intro -->\n## Intro\n\n<!-- nido:block-id=next -->\nNext\n",
        blocks: [
          {
            ...p("b0", "intro", "Intro"),
            data: {
              type: "heading",
              depth: 2,
              anchor: "intro",
              inline: [{ type: "text", value: "Intro", range: noRange }],
            },
          },
          p("b1", "next", "Next"),
        ],
      };
      const page = editing(pageDocumentToTiptap(heading, links));
      const start = page.shown.state.doc;
      page.select("Intro");
      page.press({ code, ctrlKey: true, shiftKey: true });
      expect(continuedAs(pageEditsSince(start, page.shown.state.doc))).toEqual({ b0: "list" });
      page.shown.destroy();

      const codePage = editing(pageDocumentToTiptap(document_, links));
      codePage.select("Intro");
      codePage.press({ code: "KeyC", ctrlKey: true, altKey: true });
      const code_ = codePage.shown.state.doc;
      codePage.press({ code, ctrlKey: true, shiftKey: true });
      expect(continuedAs(pageEditsSince(code_, codePage.shown.state.doc))).toEqual({ b0: "list" });
    });
  }

  /**
   * Answers a save as the app does: the blocks take the keys Core counts them by, and the returned
   * document is the next save's start.
   */
  function answered(page: ReturnType<typeof editing>, read: PageDocument) {
    const sent = page.shown.state.doc;
    const start = startOf(read, sent, { nestId: "nest", path: "notes.md", id: "page" });
    const renamed = renameKeys(sent, start, [], null, { always: true });
    if (renamed === null) throw new Error("A rename expected");
    const transaction = page.shown.state.tr;
    relabel(transaction, renamed);
    page.shown.view.dispatch(transaction);
    return page.shown.state.doc;
  }

  /** The key of the first top-level block, which a list's ID goes with. */
  const firstKey = (doc: { firstChild: { attrs: Record<string, unknown> } | null }) =>
    String(doc.firstChild?.attrs.key);

  const headed: PageDocument = {
    ...document_,
    text: "<!-- nido:block-id=intro -->\n## Intro\n\n<!-- nido:block-id=next -->\nNext\n",
    blocks: [
      {
        ...p("b0", "intro", "Intro"),
        data: {
          type: "heading",
          depth: 2,
          anchor: "intro",
          inline: [{ type: "text", value: "Intro", range: noRange }],
        },
      },
      p("b1", "next", "Next"),
    ],
  };
  const list = (code: string): KeyboardEventInit => ({ code, ctrlKey: true, shiftKey: true });

  for (const [from, read, first, then] of [
    ["a heading", headed, [], "Digit7"],
    ["a heading", headed, [], "Digit8"],
    ["a heading", headed, [], "Digit9"],
    ["a code block", document_, [{ code: "KeyC", ctrlKey: true, altKey: true }], "Digit8"],
    ["a paragraph", document_, [], "Digit8"],
  ] as const) {
    it(`${from} made a list by ${then}, saved, keeps its ID at the same key again`, () => {
      const page = editing(pageDocumentToTiptap(read, links));
      page.select("Intro");
      first.forEach((key) => page.press(key));
      page.press(list(then));
      if (from === "a paragraph") page.shown.commands.insertContent("!");
      const saved = answered(page, read);
      const listKey = firstKey(saved);
      page.press(list(then));
      expect(page.blocks()[0]).not.toMatch(/List$/u);
      expect(continuedAs(pageEditsSince(saved, page.shown.state.doc))[listKey]).toBe("paragraph");
    });
  }

  it("a paragraph made a to-do, saved, keeps its ID made a numbered list", () => {
    const page = editing(pageDocumentToTiptap(document_, links));
    page.select("Intro");
    page.press(list("Digit9"));
    const saved = answered(page, document_);
    const listKey = firstKey(saved);
    page.press(list("Digit7"));
    expect(page.blocks()[0]).toBe("orderedList");
    expect(continuedAs(pageEditsSince(saved, page.shown.state.doc))[listKey]).toBe("list");
  });

  it("a list made by a key and taken off again before any save keeps its ID", () => {
    const page = editing(pageDocumentToTiptap(document_, links));
    const start = page.shown.state.doc;
    page.select("Intro");
    page.press(list("Digit8"));
    page.press(list("Digit8"));
    page.press(list("Digit8"));
    const saved = answered(page, document_);
    const listKey = firstKey(saved);
    page.press(list("Digit8"));
    expect(continuedAs(pageEditsSince(saved, page.shown.state.doc))[listKey]).toBe("paragraph");
    expect(start.firstChild?.attrs.blockId).toBe("intro");
  });

  const switches: [string, string][] = [
    ["Digit8", "Digit7"],
    ["Digit7", "Digit8"],
  ];
  for (const [first, then] of switches) {
    it(`a paragraph made a list by ${first}, then ${then} before a save, leaves its ID to the list`, () => {
      const page = editing(pageDocumentToTiptap(document_, links));
      const start = page.shown.state.doc;
      page.select("Intro");
      page.press(list(first));
      page.press(list(then));
      expect(page.blocks()[0]).toBe(then === "Digit7" ? "orderedList" : "bulletList");
      expect(page.shown.state.doc.firstChild?.attrs.blockId).toBe("intro");
      expect(continuedAs(pageEditsSince(start, page.shown.state.doc))).toEqual({ b0: "list" });
    });
  }

  it("a numbered list made bulleted keeps its items' IDs", () => {
    const page = editing(pageDocumentToTiptap(document_, links));
    const start = page.shown.state.doc;
    page.select("Intro");
    page.press({ code: "Digit7", ctrlKey: true, shiftKey: true });
    page.press({ code: "Digit8", ctrlKey: true, shiftKey: true });
    expect(page.blocks()[0]).toBe("bulletList");
    expect(continued(pageEditsSince(start, page.shown.state.doc))).toEqual(["b0"]);
    page.press({ code: "Digit9", ctrlKey: true, shiftKey: true });
    expect(page.blocks()[0]).toBe("bulletList");
    expect(page.shown.state.doc.firstChild?.firstChild?.attrs.checked).toBe(false);
    expect(continued(pageEditsSince(start, page.shown.state.doc))).toEqual(["b0"]);
  });
});

describe("the code block key on a line with links, pictures and styles", () => {
  it("keeps each as its Markdown text in the code", () => {
    const page = editing({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            text("See "),
            { type: "nidoWikiLink", attrs: { source: "[[Other page]]", label: "Other page" } },
            text(" and "),
            { type: "nidoImage", attrs: { source: "![pic](pic.png)" } },
            text(" and "),
            {
              ...text("a link"),
              marks: [
                {
                  type: "nidoLink",
                  attrs: { href: "https://example.com", rawHref: "https://example.com" },
                },
              ],
            },
            text(" "),
            { ...text("bold"), marks: [{ type: "bold" }] },
            text(" "),
            { ...text("x`y"), marks: [{ type: "code" }] },
            text(" end."),
          ],
        },
      ],
    });
    const line =
      "See [[Other page]] and ![pic](pic.png) and [a link](https://example.com) **bold** ``x`y`` end.";
    page.select("end");
    expect(page.press({ code: "KeyC", ctrlKey: true, altKey: true })).toBe(true);
    expect(page.blocks()).toEqual(["nidoCode"]);
    expect(page.shown.state.doc.textContent).toBe(line);
    expect(page.press({ code: "KeyC", ctrlKey: true, altKey: true })).toBe(true);
    expect(page.blocks()).toEqual(["paragraph"]);
    expect(page.shown.state.doc.textContent).toBe(line);
  });

  it("in a list item, takes the text out of its list into one code block, with its Markdown", () => {
    const item = (content: JSONContent[]): JSONContent => ({
      type: "listItem",
      content: [{ type: "paragraph", content }],
    });
    const page = editing({
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            item([text("a "), { ...text("bold"), marks: [{ type: "bold" }] }, text(" item")]),
          ],
        },
      ],
    });
    page.select("item");
    expect(page.press({ code: "KeyC", ctrlKey: true, altKey: true })).toBe(true);
    expect(page.blocks()).toEqual(["nidoCode"]);
    expect(page.shown.state.doc.textContent).toBe("a **bold** item");
  });
});

describe("the keys that move and duplicate a block", () => {
  it("Alt+Shift+Up and Alt+Shift+Down move the block with the cursor", () => {
    const page = editing();
    page.select("Words");
    expect(page.press({ code: "ArrowDown", altKey: true, shiftKey: true })).toBe(true);
    expect(page.blocks()).toEqual(["h2", "paragraph", "blockquote", "nidoCode"]);
    expect(page.press({ code: "ArrowUp", altKey: true, shiftKey: true })).toBe(true);
    expect(page.blocks()).toEqual(["paragraph", "h2", "blockquote", "nidoCode"]);
  });

  it("take the key where nothing can move, so the browser doesn't change the selection", () => {
    const page = editing();
    page.select("Words");
    expect(page.press({ code: "ArrowUp", altKey: true, shiftKey: true })).toBe(true);
    expect(page.blocks()).toEqual(["paragraph", "h2", "blockquote", "nidoCode"]);
  });

  it("Ctrl+Shift+P asks for the Move to window, but not on a read-only page", () => {
    const page = editing();
    const asked = vi.fn();
    page.shown.view.dom.addEventListener(MOVE_TO_EVENT, asked);
    page.select("Words");
    expect(page.press({ code: "KeyP", key: "P", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(asked).toHaveBeenCalledTimes(1);
    page.shown.setEditable(false);
    expect(page.press({ code: "KeyP", key: "P", ctrlKey: true, shiftKey: true })).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+D duplicates the block, also in code, and leaves the key alone on a read-only page", () => {
    const page = editing();
    page.select("code");
    expect(page.press({ code: "KeyD", key: "d", ctrlKey: true })).toBe(true);
    expect(page.blocks()).toEqual(["paragraph", "h2", "blockquote", "nidoCode", "nidoCode"]);
    page.shown.setEditable(false);
    expect(page.press({ code: "KeyD", key: "d", ctrlKey: true })).toBe(false);
    expect(page.blocks()).toHaveLength(5);
  });
});
