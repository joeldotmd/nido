import type {
  BlockData,
  ListMarker,
  PageBlock,
  PageDocument,
  PageInline,
} from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import { listsAsWritten } from "./list-joins";
import { PageTyping } from "./page-typing";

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
const item = (
  key: string,
  words: string,
  children: PageBlock[] = [],
  checked: boolean | null = null,
) => block(key, { type: "list-item", checked, inline: [text(words)] }, children);
function list(key: string, marker: ListMarker, items: PageBlock[], start = 1): PageBlock {
  const ordered = marker === "." || marker === ")";
  return block(key, { type: "list", ordered, start: ordered ? start : null, marker }, items);
}

/** A Page of `blocks`. */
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

/** A bullet list and a to-do list, each with a nested list, and a list inside a quote. */
const nested = () =>
  page([
    list("b0", "-", [
      item("b0.0", "one", [list("b0.0.1", "-", [item("b0.0.1.0", "inner")])]),
      item("b0.1", "two"),
    ]),
    p("b1", "between"),
    list("b2", "-", [
      item("b2.0", "done", [list("b2.0.1", "-", [item("b2.0.1.0", "sub", [], false)])], true),
    ]),
    block("b3", { type: "quote" }, [list("b3.0", "-", [item("b3.0.0", "quoted")])]),
  ]);

type Shape = string | Shape[] | { [list: string]: Shape[] };

/** A block as the tests read it: a list as its type and items, an item as its text and blocks. */
function shapeOf(node: ProseMirrorNode): Shape {
  if (node.type.name.endsWith("List")) return { [node.type.name]: node.children.map(shapeOf) };
  if (node.type.name !== "listItem" && node.type.name !== "taskItem") return node.textContent;
  const [first, ...rest] = node.children;
  const own = first?.textContent ?? "";
  return rest.length > 0 ? [own, ...rest.map(shapeOf)] : own;
}

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(document: PageDocument) {
  editor = new Editor({
    extensions: [...pageExtensions(), PageTyping],
    content: pageDocumentToTiptap(document, links),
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
    /** The top-level blocks: a list as its type and items, an item as its text and blocks. */
    shape: () => shown.state.doc.children.map(shapeOf),
  };
}

describe("lists in a Page", () => {
  it("an item takes typing, at the top level and nested", () => {
    const page = editing(nested());
    page.editor.commands.insertContentAt(page.at("two"), "!");
    page.editor.commands.insertContentAt(page.at("inner"), "?");
    expect(page.shape()[0]).toEqual({ bulletList: [["one", { bulletList: ["inner?"] }], "two!"] });
  });

  it("Enter starts a new item, at the top level and nested; on an empty last item it leaves the list", () => {
    const page = editing(nested());
    page.press("Enter", page.at("inner"));
    page.press("Enter", page.at("two"));
    expect(page.shape()[0]).toEqual({
      bulletList: [["one", { bulletList: ["inner", ""] }], "two", ""],
    });
    page.press("Enter");
    expect(page.shape().slice(0, 2)).toEqual([
      { bulletList: [["one", { bulletList: ["inner", ""] }], "two"] },
      "",
    ]);
  });

  it("Tab indents an item under the one above, Shift+Tab outdents it, and undo puts it back", () => {
    const page = editing(nested());
    const before = page.editor.state.doc;
    page.press("Tab", page.at("two"));
    expect(page.shape()[0]).toEqual({ bulletList: [["one", { bulletList: ["inner", "two"] }]] });
    page.press("Shift-Tab", page.at("inner"));
    expect(page.shape()[0]).toEqual({ bulletList: ["one", ["inner", { bulletList: ["two"] }]] });
    page.press("Shift-Tab", page.at("one"));
    expect(page.shape().slice(0, 2)).toEqual([
      "one",
      { bulletList: [["inner", { bulletList: ["two"] }]] },
    ]);
    page.editor.commands.undo();
    page.editor.commands.undo();
    page.editor.commands.undo();
    expect(page.editor.state.doc.eq(before)).toBe(true);
  });

  it("Tab on a to-do nests it; on a first item it keeps the focus in the Page and changes nothing", () => {
    const page = editing(nested());
    const before = page.editor.state.doc;
    page.press("Tab", page.at("one"));
    page.press("Tab", page.at("sub"));
    expect(page.editor.state.doc.eq(before)).toBe(true);
    expect(page.press("Tab", page.at("one"))).toBe(true);
    page.press("Enter", page.at("sub"));
    page.press("Tab");
    expect(page.shape()[2]).toEqual({
      taskList: [["done", { taskList: [["sub", { taskList: [""] }]] }]],
    });
  });

  it("Tab outside a list is left to the browser, which moves the focus", () => {
    const page = editing(nested());
    expect(page.press("Tab", page.at("between"))).toBe(false);
    expect(page.press("Shift-Tab", page.at("between"))).toBe(false);
  });

  it("Backspace at the start of an item that isn't the first takes it out of the list", () => {
    const page = editing(nested());
    page.press("Backspace", page.at("two", true));
    expect(page.shape().slice(0, 2)).toEqual([
      { bulletList: [["one", { bulletList: ["inner"] }]] },
      "two",
    ]);
  });

  it("ticking a box changes it, at the top level and nested", () => {
    const page = editing(nested());
    const boxes = page.editor.view.dom.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    expect([...boxes].map((box) => box.getAttribute("aria-label"))).toEqual([
      "To-do: done",
      "To-do: sub",
    ]);
    // As a click does; the test's DOM changes the box but sends no change for it.
    for (const box of boxes) {
      box.checked = !box.checked;
      box.dispatchEvent(new Event("change"));
    }
    const checked: unknown[] = [];
    page.editor.state.doc.descendants((node) => {
      if (node.type.name === "taskItem") checked.push(node.attrs.checked);
    });
    expect(checked).toEqual([false, true]);
  });

  describe("ticking a box leaves the focus", () => {
    /** Makes the screen's main pointer a finger (`coarse`) or a mouse. */
    function pointer(coarse: boolean) {
      const matchMedia = window.matchMedia.bind(window);
      vi.stubGlobal("matchMedia", (query: string) =>
        query === "(pointer: coarse)"
          ? Object.defineProperty(matchMedia(query), "matches", { value: coarse })
          : matchMedia(query),
      );
    }
    afterEach(() => vi.unstubAllGlobals());

    /** Ticks the first box, as a tap does; answers whether the Page has the focus a frame after. */
    async function tickFirst(page: ReturnType<typeof editing>) {
      document.body.append(page.editor.view.dom.parentElement ?? page.editor.view.dom);
      const box = page.editor.view.dom.querySelector<HTMLInputElement>("input[type=checkbox]");
      if (box === null) throw new Error("No box");
      box.checked = !box.checked;
      box.dispatchEvent(new Event("change", { bubbles: true }));
      // The editor kit moves the focus a frame later.
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return page.editor.view.hasFocus();
    }
    const firstChecked = (page: ReturnType<typeof editing>) => {
      let checked: unknown = null;
      page.editor.state.doc.descendants((node) => {
        if (checked === null && node.type.name === "taskItem") checked = node.attrs.checked;
        return checked === null;
      });
      return checked;
    };

    it("on a touch screen: the box is ticked and the Page doesn't take the focus", async () => {
      pointer(true);
      const page = editing(nested());
      expect(await tickFirst(page)).toBe(false);
      expect(firstChecked(page)).toBe(false);
      page.editor.commands.undo();
      expect(firstChecked(page)).toBe(true);
    });

    it("with a mouse: the box is ticked and the Page takes the focus, as before", async () => {
      pointer(false);
      const page = editing(nested());
      expect(await tickFirst(page)).toBe(true);
      expect(firstChecked(page)).toBe(false);
    });

    describe("a box in a callout ticks, as in a list anywhere else", () => {
      const quoted = () =>
        page([
          block("b0", { type: "callout", kind: "note", title: [] }, [
            list("b0.0", "-", [item("b0.0.0", "noted", [], false)]),
          ]),
        ]);
      for (const coarse of [true, false]) {
        it(coarse ? "on a touch screen" : "with a mouse", async () => {
          pointer(coarse);
          const page = editing(quoted());
          await tickFirst(page);
          expect(firstChecked(page)).toBe(true);
          const box = page.editor.view.dom.querySelector<HTMLInputElement>("input[type=checkbox]");
          expect(box?.checked).toBe(true);
        });
      }
    });
  });

  it("a list inside a quote takes typing, Enter and Tab", () => {
    const page = editing(nested());
    page.editor.commands.insertContentAt(page.at("quoted"), "!");
    expect(page.press("Enter", page.at("quoted!"))).toBe(true);
    page.editor.commands.insertContent("next");
    expect(page.press("Tab")).toBe(true);
    const quote = page.editor.state.doc.child(3);
    expect(quote.type.name).toBe("blockquote");
    expect(shapeOf(quote.child(0))).toEqual({
      bulletList: [["quoted!", { bulletList: ["next"] }]],
    });
  });
});

describe("a divider or a table in a list item", () => {
  const divider = (key: string) => block(key, { type: "thematic-break" });
  /** An item holding a paragraph, a divider and a paragraph; a list ending in a divider. */
  const holding = () =>
    page([
      list("b0", "-", [item("b0.0", "upper", [divider("b0.0.0"), p("b0.0.1", "lower")])]),
      p("b1", "between"),
      list("b2", "-", [item("b2.0", "last", [divider("b2.0.0")])]),
      p("b3", "below"),
    ]);
  const selected = (page: ReturnType<typeof editing>) => {
    const { selection } = page.editor.state;
    return selection instanceof NodeSelection ? selection.node.type.name : null;
  };

  it("Backspace right below one in an item selects it first, and the second Backspace removes it", () => {
    const page = editing(holding());
    page.press("Backspace", page.at("lower", true));
    expect(selected(page)).toBe("horizontalRule");
    expect(page.shape()[0]).toEqual({ bulletList: [["upper", "", "lower"]] });
    page.press("Backspace");
    expect(page.shape()[0]).toEqual({ bulletList: [["upper", "lower"]] });
  });

  it("Delete right above one in an item selects it first", () => {
    const page = editing(holding());
    page.press("Delete", page.at("upper"));
    expect(selected(page)).toBe("horizontalRule");
    expect(page.shape()[0]).toEqual({ bulletList: [["upper", "", "lower"]] });
  });

  it("Backspace below a list whose last item ends in one selects it first, and moves nothing", () => {
    const page = editing(holding());
    page.press("Backspace", page.at("below", true));
    expect(selected(page)).toBe("horizontalRule");
    expect(page.shape().slice(2)).toEqual([{ bulletList: [["last", ""]] }, "below"]);
    page.press("Backspace");
    expect(page.shape().slice(2)).toEqual([{ bulletList: ["last"] }, "below"]);
  });
});

describe("two lists that end up touching", () => {
  /** Lists with paragraphs between: the same marker, then other markers, then a to-do list. */
  const apart = () =>
    page([
      list("b0", "-", [item("b0.0", "a")]),
      p("b1", "one"),
      list("b2", "-", [item("b2.0", "b")]),
      p("b3", "two"),
      list("b4", ".", [item("b4.0", "first"), item("b4.1", "second")], 3),
      p("b5", "three"),
      list("b6", ".", [item("b6.0", "third")]),
      p("b7", "four"),
      list("b8", ")", [item("b8.0", "other")]),
      p("b9", "five"),
      list("b10", "*", [item("b10.0", "star")]),
      p("b11", "six"),
      list("b12", "*", [item("b12.0", "task", [], true)]),
    ]);

  /** Deletes the paragraph saying `words`, as selecting it whole and pressing Backspace does. */
  function deleteParagraph(page: ReturnType<typeof editing>, words: string) {
    const start = page.at(words, true) - 1;
    page.editor.commands.deleteRange({ from: start, to: start + words.length + 2 });
  }

  it("with the same marker are one list at once; undo brings back the paragraph and both lists", () => {
    const page = editing(apart());
    const before = page.editor.state.doc;
    deleteParagraph(page, "one");
    expect(page.shape().slice(0, 2)).toEqual([{ bulletList: ["a", "b"] }, "two"]);
    page.editor.commands.undo();
    expect(page.editor.state.doc.eq(before)).toBe(true);
  });

  it("a numbered list joined is numbered through, from the first list's start", () => {
    const page = editing(apart());
    deleteParagraph(page, "three");
    const joined = page.editor.state.doc.child(4);
    expect(page.shape()[4]).toEqual({ orderedList: ["first", "second", "third"] });
    expect(joined.attrs.start).toBe(3);
    expect(page.editor.view.dom.querySelectorAll("ol")[0]?.getAttribute("start")).toBe("3");
  });

  it("with different markers stay two", () => {
    const page = editing(apart());
    deleteParagraph(page, "two");
    deleteParagraph(page, "four");
    expect(page.shape().filter((block) => typeof block !== "string")).toHaveLength(7);
  });

  it("a to-do list beside a bullet list with its marker becomes one list showing its boxes as text", () => {
    const page = editing(apart());
    deleteParagraph(page, "six");
    expect(page.shape().at(-1)).toEqual({ bulletList: ["star", "[x] task"] });
    const items = page.editor.state.doc.lastChild?.children ?? [];
    expect(items.map((node) => node.attrs.box)).toEqual([null, "[x] "]);
  });

  /** One item holding a list, a paragraph and a list. */
  const apartInItem = () =>
    page([
      list("b0", "-", [
        item("b0.0", "one", [
          list("b0.0.1", "-", [item("b0.0.1.0", "x")]),
          p("b0.0.2", "mid"),
          list("b0.0.3", "-", [item("b0.0.3.0", "y")]),
        ]),
      ]),
    ]);

  it("in a list item, Backspace twice on the paragraph between two lists joins them with no empty item; undo brings it back", () => {
    const page = editing(apartInItem());
    const before = page.editor.state.doc;
    const from = page.at("mid", true);
    page.editor.commands.setTextSelection({ from, to: from + "mid".length });
    expect(page.press("Backspace")).toBe(true);
    expect(page.press("Backspace")).toBe(true);
    expect(page.shape()).toEqual([{ bulletList: [["one", { bulletList: ["x", "y"] }]] }]);
    expect(page.editor.state.selection.from).toBe(page.at("x"));
    while (page.editor.commands.undo());
    expect(page.editor.state.doc.eq(before)).toBe(true);
  });

  it("a list the editor made has no marker yet, so it isn't joined: Core's answer shows the file", () => {
    const page = editing(apart());
    page.press("Enter", page.at("a"));
    page.press("Enter");
    page.editor.commands.insertContentAt(page.at("one", true), {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text: "new" }] }],
        },
      ],
    });
    expect(page.shape().filter((block) => typeof block !== "string").length).toBeGreaterThan(6);
  });
});

describe("a mixed list", () => {
  const mixed = () =>
    page([
      list("b0", "-", [
        item("b0.0", "plain"),
        item("b0.1", "done", [], true),
        item("b0.2", "todo", [], false),
      ]),
    ]);
  function removeFirstItem(page: ReturnType<typeof editing>) {
    const first = page.editor.state.doc.child(0).child(0);
    page.editor.commands.deleteRange({ from: 1, to: 1 + first.nodeSize });
  }

  it("that loses its last plain item is a to-do list again at once, ticks and keys kept; undo brings both back", () => {
    const page = editing(mixed());
    const before = page.editor.state.doc;
    expect(page.shape()).toEqual([{ bulletList: ["plain", "[x] done", "[ ] todo"] }]);
    removeFirstItem(page);
    expect(page.shape()).toEqual([{ taskList: ["done", "todo"] }]);
    const items = page.editor.state.doc.child(0).children;
    expect(items.map((node) => [node.attrs.key, node.attrs.checked])).toEqual([
      ["b0.1", true],
      ["b0.2", false],
    ]);
    const boxes = page.editor.view.dom.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    expect([...boxes].map((box) => [box.getAttribute("aria-label"), box.checked])).toEqual([
      ["To-do: done", true],
      ["To-do: todo", false],
    ]);
    page.editor.commands.undo();
    expect(page.editor.state.doc.eq(before)).toBe(true);
  });

  it("an item whose box was typed over is plain, so the list stays mixed", () => {
    const page = editing(mixed());
    const box = page.at("[x] done", true);
    page.editor.commands.deleteRange({ from: box, to: box + 1 });
    removeFirstItem(page);
    expect(page.shape()).toEqual([{ bulletList: ["x] done", "[ ] todo"] }]);
  });
});

describe("lists as the file reads them", () => {
  const empty = (key: string) => block(key, { type: "paragraph", inline: [] });

  it("a to-do list split inside an item and below it: both joined, every word kept", () => {
    const document = page([
      list("b0", "-", [
        item(
          "b0.0",
          "xray",
          [
            list("b0.0.0", "-", [item("b0.0.0.0", "inner one")]),
            empty("b0.0.1"),
            list("b0.0.2", "-", [item("b0.0.2.0", "inner two")]),
          ],
          false,
        ),
      ]),
      empty("b1"),
      list("b2", "-", [item("b2.0", "plain")]),
    ]);
    const doc = editing(document).editor.state.doc;
    const written = listsAsWritten(doc, () => false);
    expect(written.children.map(shapeOf)).toEqual([
      { bulletList: [["[ ] xray", { bulletList: ["inner one", "inner two"] }], "plain"] },
    ]);
  });

  it("without a gap it answers the same document", () => {
    const doc = editing(nested()).editor.state.doc;
    expect(listsAsWritten(doc, () => false)).toBe(doc);
  });
});
