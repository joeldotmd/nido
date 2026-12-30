import type {
  BlockData,
  ListMarker,
  PageBlock,
  PageDocument,
  PageInline,
} from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageExtensions } from "./page-schema";
import { listsAsWritten } from "./list-joins";
import { runPageKey, type PageKeyCommand } from "./page-keys";
import { PageTyping } from "./page-typing";
import { SLASH_ROWS } from "./slash-menu-items";
import { turnInto } from "./turn-into";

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

/** A block as the tests read it: a list as its type and items, an item as its box, text and blocks. */
function shapeOf(node: ProseMirrorNode): Shape {
  if (node.type.name.endsWith("List")) return { [node.type.name]: node.children.map(shapeOf) };
  if (node.type.name !== "listItem") return node.textContent;
  const [first, ...rest] = node.children;
  const { checked } = node.attrs;
  const own = (checked === null ? "" : checked ? "[x] " : "[ ] ") + (first?.textContent ?? "");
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
      bulletList: [["[x] done", { bulletList: [["[ ] sub", { bulletList: ["[ ] "] }]] }]],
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
      if (typeof node.attrs.checked === "boolean") checked.push(node.attrs.checked);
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
        if (checked === null && node.type.name === "listItem") checked = node.attrs.checked;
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

describe("a list whose new first item has an ID", () => {
  const named = (id: string, of: PageBlock) => ({ ...of, id });
  const items = () => [
    item("b0.0", "one"),
    named("id-two", item("b0.1", "two")),
    item("b0.2", "x"),
  ];
  /** Each list's ID, then its items', after `change`, which one undo takes back. */
  function idsAfter(blocks: PageBlock[], change: (shown: ReturnType<typeof editing>) => void) {
    const shown = editing(page(blocks));
    const start = shown.editor.state.doc;
    change(shown);
    const made = shown.editor.state.doc.children.filter(({ childCount }) => childCount > 0);
    const lists = made.filter(({ type }) => type.name.endsWith("List"));
    shown.editor.commands.undo();
    expect(shown.editor.state.doc.eq(start)).toBe(true);
    return lists.map((made) => [made, ...made.children].map(({ attrs }) => attrs.blockId));
  }
  const numbered = (from: string, to: string) => (shown: ReturnType<typeof editing>) => {
    shown.editor.commands.setTextSelection({ from: shown.at(from, true), to: shown.at(to) });
    runPageKey(shown.editor, "page.numberedList");
  };
  const text = p("b1", "text");

  it("takes that ID, as a file can't give both one", () => {
    expect(idsAfter([list("b0", "-", items()), text], numbered("two", "text"))).toEqual([
      [null, null],
      ["id-two", null, null, null],
    ]);
    const deleted = idsAfter([list("b0", "-", items())], (shown) => {
      const start = shown.at("one", true) - 2;
      shown.editor.view.dispatch(shown.editor.state.tr.delete(start, start + "one".length + 4));
    });
    expect(deleted).toEqual([["id-two", null, null]]);
  });

  it("takes it when its key takes the item above off, which takes the list's own", () => {
    const blocks = () => [named("id-list", list("b0", "-", items()))];
    const off = (words: string, ids: unknown[]) => (shown: ReturnType<typeof editing>) => {
      shown.editor.commands.setTextSelection(shown.at(words));
      runPageKey(shown.editor, "page.bulletedList");
      const { doc } = shown.editor.state;
      expect(doc.children.map(({ attrs }) => attrs.blockId)).toEqual(ids);
    };
    expect(idsAfter(blocks(), off("one", ["id-list", "id-two"]))).toEqual([["id-two", null, null]]);
    // The items below a split are a list of their own.
    const four = named("id-x", item("b0.2", "four"));
    const split = named("id-list", list("b0", "-", [...items().slice(0, 2), four]));
    expect(idsAfter([split], off("two", ["id-list", "id-two", "id-x"]))).toEqual([
      ["id-list", null],
      ["id-x", null],
    ]);
  });

  describe("gives the ID it had to the item that was first", () => {
    const blocks = () => [named("id-list", list("b0", "-", items()))];
    /** Every block's words with the ID above it, a list's on its first item, after `change`. */
    function wordsAndIds(
      change: (shown: ReturnType<typeof editing>) => void,
      of: PageBlock[] = blocks(),
    ) {
      const shown = editing(page(of));
      const start = shown.editor.state.doc;
      change(shown);
      const found: string[] = [];
      const visit = (node: ProseMirrorNode, above: unknown) =>
        node.forEach((child, _offset, index) => {
          const id = child.attrs.blockId ?? (index === 0 ? above : null);
          if (child.isTextblock) found.push(`${child.textContent}: ${id ?? "none"}`);
          else visit(child, id);
        });
      visit(shown.editor.state.doc, null);
      shown.editor.commands.undo();
      expect(shown.editor.state.doc.eq(start)).toBe(true);
      return found;
    }
    const pressing =
      (words: string, key: PageKeyCommand) => (shown: ReturnType<typeof editing>) => {
        shown.editor.commands.setTextSelection(shown.at(words));
        runPageKey(shown.editor, key);
      };

    it("when it moves down, or the next one moves up", () => {
      const moved = ["two: id-two", "one: id-list", "x: none"];
      expect(wordsAndIds(pressing("one", "page.moveDown"))).toEqual(moved);
      expect(wordsAndIds(pressing("two", "page.moveUp"))).toEqual(moved);
    });

    it("when Backspace or Shift+Tab takes it out of the list", () => {
      const out = ["one: id-list", "two: id-two", "x: none"];
      expect(wordsAndIds((shown) => shown.press("Backspace", shown.at("one", true)))).toEqual(out);
      expect(wordsAndIds((shown) => shown.press("Shift-Tab", shown.at("one")))).toEqual(out);
    });

    it("when it goes from a nested list to the one around it", () => {
      const inner = named("id-list", list("b0.0.1", "-", items()));
      const nest = [list("b9", "-", [item("b9.0", "outer", [inner])])];
      expect(wordsAndIds((shown) => shown.press("Shift-Tab", shown.at("one")), nest)).toEqual([
        "outer: none",
        "one: id-list",
        "two: id-two",
        "x: none",
      ]);
    });

    it("when a key takes it and the next one out of the list", () => {
      const [one, two, last] = items();
      const three = [named("id-list", list("b0", "-", [one!, two!, named("id-x", last!)]))];
      const off = (shown: ReturnType<typeof editing>) => {
        shown.editor.commands.setTextSelection({ from: shown.at("one"), to: shown.at("two") });
        runPageKey(shown.editor, "page.bulletedList");
      };
      expect(wordsAndIds(off, three)).toEqual(["one: id-list", "two: id-two", "x: id-x"]);
    });

    it.each(["-", "."] as const)(
      "keeps one ID where a deletion makes two first items one, %s",
      (mark) => {
        const upper = named("id-upper", list("b0", "-", [item("b0.0", "up")]));
        const low = [item("b1.0", "one"), named("id-two", item("b1.1", "two"))];
        const blocks = [upper, p("b2", "gone"), named("id-list", list("b1", mark, low))];
        for (const [from, to, words] of [
          ["up", "one", "upone"],
          ["u", "ne", "une"],
        ] as const) {
          const merged = wordsAndIds((shown) => {
            const { state, view } = shown.editor;
            let end = 0;
            state.doc.descendants((node, position) => {
              if (node.isText && node.text === "one") end = position + "one".indexOf(to);
            });
            view.dispatch(state.tr.delete(shown.at(from), end));
          }, blocks);
          expect(merged).toEqual([`${words}: id-upper`, "two: id-two"]);
        }
      },
    );

    it("when Turn into puts an item with an ID above it", () => {
      const upper = list("b0", ".", [item("b0.0", "Aa"), named("id-item", item("b0.1", "Bb"))]);
      const lower = named("id-low", list("b1", "-", [item("b1.0", "Cc")]));
      const row = SLASH_ROWS.flat().find((each) => each.id === "bulletedList");
      if (row === undefined || !("command" in row)) throw new Error("no Bulleted list row");
      const turned = wordsAndIds(
        (shown) => {
          const from = shown.at("Bb", true) - 2;
          turnInto(shown.editor, { from, to: from + "Bb".length + 4 }, row);
        },
        [named("id-up", upper), lower],
      );
      expect(turned).toEqual(["Aa: id-up", "Bb: id-item", "Cc: id-low"]);
    });

    it("but not once that item is deleted", () => {
      const deleted = wordsAndIds((shown) => {
        const start = shown.at("one", true) - 2;
        shown.editor.view.dispatch(shown.editor.state.tr.delete(start, start + "one".length + 4));
      });
      expect(deleted).toEqual(["two: id-two", "x: none"]);
    });
  });

  it("takes it from the bullets left below, whose own ID goes with the numbered items", () => {
    const blocks = [text, named("id-list", list("b0", "-", items()))];
    expect(idsAfter(blocks, numbered("text", "one"))).toEqual([
      [null, null, "id-list"],
      ["id-two", null, null],
    ]);
  });
});

describe("a list with an ID that joins the one above it", () => {
  const named = (id: string, of: PageBlock) => ({ ...of, id });
  const below = () => named("id-low", list("b1", "-", [item("b1.0", "low"), item("b1.1", "last")]));
  /** The IDs of the only list left and of its items, after `change`, which one undo takes back. */
  function idsAfter(above: PageBlock[], change: (shown: ReturnType<typeof editing>) => void) {
    const shown = editing(page([...above, below()]));
    const start = shown.editor.state.doc;
    change(shown);
    const made = shown.editor.state.doc.child(0);
    expect(shown.editor.state.doc.childCount).toBe(1);
    shown.editor.commands.undo();
    expect(shown.editor.state.doc.eq(start)).toBe(true);
    return [made.attrs.blockId, ...made.children.map(({ attrs }) => attrs.blockId)];
  }
  const press = (words: string, key: PageKeyCommand) => (shown: ReturnType<typeof editing>) => {
    shown.editor.commands.setTextSelection(shown.at(words));
    runPageKey(shown.editor, key);
  };

  it.each(["page.toDo", "page.bulletedList"] as const)("keeps it, with %s on text", (key) => {
    const words = p("b0", "text");
    expect(idsAfter([words], press("text", key))).toEqual(["id-low", null, null, null]);
    expect(idsAfter([named("id-up", words)], press("text", key))).toEqual([
      "id-up",
      null,
      "id-low",
      null,
    ]);
  });

  it("gives it to its first item below a list that was there already", () => {
    const numbers = () => list("b0", ".", [item("b0.0", "one")]);
    const kept = [null, null, "id-low", null];
    expect(idsAfter([numbers()], press("one", "page.bulletedList"))).toEqual(kept);
    expect(idsAfter([numbers()], press("last", "page.numberedList"))).toEqual(kept);
  });

  it("gives it to its first item when the text between them is deleted", () => {
    const above = [list("b0", "-", [item("b0.0", "one")]), p("b2", "gone")];
    const ids = idsAfter(above, (shown) => {
      const start = shown.at("gone", true) - 1;
      shown.editor.commands.deleteRange({ from: start, to: start + "gone".length + 2 });
    });
    expect(ids).toEqual([null, null, "id-low", null]);
  });
});

describe("a list key from part of a list in another block to the text below", () => {
  const inside = () => list("b0.0", "-", [item("b0.0.0", "one"), item("b0.0.1", "two")]);
  const quote = () => block("b0", { type: "quote" }, [inside()]);
  const callout = () => block("b0", { type: "callout", kind: "note", title: [] }, [inside()]);

  it.each([
    ["a quote", "page.toDo", quote, ["one", "[ ] two", "[ ] after"]],
    ["a quote", "page.bulletedList", quote, ["one", "two", "after"]],
    ["a callout", "page.toDo", callout, ["one", "[ ] two", "[ ] after"]],
  ] as const)("keeps the ID of %s, with %s", (_name, key, around, items) => {
    const shown = editing(page([{ ...around(), id: "id-around" }, p("b1", "after")]));
    const start = shown.editor.state.doc;
    shown.editor.commands.setTextSelection({ from: shown.at("two"), to: shown.at("after") });
    runPageKey(shown.editor, key);
    expect(shown.shape()).toContainEqual({ bulletList: items });
    const ids: unknown[] = [];
    shown.editor.state.doc.descendants(({ attrs }) => void ids.push(attrs.blockId));
    expect(ids.filter((id) => id === "id-around")).toHaveLength(1);
    shown.editor.commands.undo();
    expect(shown.editor.state.doc.eq(start)).toBe(true);
  });

  it("the to-do key boxes the selected nested bullets of a numbered list", () => {
    const nest = list("b0.0.1", "-", [item("b0.0.1.0", "two"), item("b0.0.1.1", "three")]);
    const shown = editing(page([list("b0", ".", [item("b0.0", "one", [nest])])]));
    shown.editor.commands.setTextSelection({ from: shown.at("one"), to: shown.at("three") });
    runPageKey(shown.editor, "page.toDo");
    expect(shown.shape()).toEqual([
      { orderedList: [["[ ] one", { bulletList: ["[ ] two", "[ ] three"] }]] },
    ]);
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

  it("a to-do list beside a bullet list with its marker becomes one list, each item its own kind", () => {
    const page = editing(apart());
    deleteParagraph(page, "six");
    expect(page.shape().at(-1)).toEqual({ bulletList: ["star", "[x] task"] });
    expect(
      page.editor.view.dom.querySelectorAll("ul:last-child > li > label > input"),
    ).toHaveLength(1);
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
  const mixedShape = ["plain", "[x] done", "[ ] todo"];

  it("shows a box on each to-do and none on a bullet, on screen and while editing", () => {
    for (const editable of [false, true]) {
      const page = editing(mixed());
      page.editor.setEditable(editable);
      const items = [...page.editor.view.dom.querySelectorAll("li")];
      expect(items.map((item) => item.querySelector("input")?.checked ?? null)).toEqual([
        null,
        true,
        false,
      ]);
      expect(items.map((item) => item.querySelector("p")?.textContent)).toEqual([
        "plain",
        "done",
        "todo",
      ]);
      editor?.destroy();
    }
  });

  it("the bullet and to-do keys change only the selected items; undo puts them back", () => {
    const page = editing(mixed());
    const before = page.editor.state.doc;
    page.editor.commands.setTextSelection(page.at("plain"));
    runPageKey(page.editor, "page.toDo");
    expect(page.shape()).toEqual([{ bulletList: ["[ ] plain", "[x] done", "[ ] todo"] }]);
    expect(page.editor.view.dom.querySelectorAll("li input")).toHaveLength(3);
    page.editor.commands.undo();
    expect(page.editor.state.doc.eq(before)).toBe(true);

    page.editor.commands.setTextSelection({ from: page.at("done"), to: page.at("todo") });
    runPageKey(page.editor, "page.bulletedList");
    expect(page.shape()).toEqual([{ bulletList: ["plain", "done", "todo"] }]);
    expect(page.editor.view.dom.querySelectorAll("li input")).toHaveLength(0);
    // Both keep their keys, so a save changes only them.
    const items = page.editor.state.doc.child(0).children;
    expect(items.map((item) => item.attrs.key)).toEqual(["b0.0", "b0.1", "b0.2"]);
  });

  it("the to-do key on a selection of both boxes the bullets and keeps the ticks", () => {
    const page = editing(mixed());
    page.editor.commands.setTextSelection({ from: page.at("plain"), to: page.at("done") });
    runPageKey(page.editor, "page.toDo");
    expect(page.shape()).toEqual([{ bulletList: ["[ ] plain", "[x] done", "[ ] todo"] }]);
  });

  it("the to-do key on a to-do takes only it out of the list", () => {
    const page = editing(mixed());
    page.editor.commands.setTextSelection(page.at("todo"));
    runPageKey(page.editor, "page.toDo");
    expect(page.shape()).toEqual([{ bulletList: ["plain", "[x] done"] }, "todo"]);
  });

  it("the keys in a nested item leave the item around it as it is", () => {
    const page = editing(nested());
    page.editor.commands.setTextSelection(page.at("inner"));
    runPageKey(page.editor, "page.toDo");
    expect(page.shape()[0]).toEqual({
      bulletList: [["one", { bulletList: ["[ ] inner"] }], "two"],
    });
  });

  describe("a selection from a list to the paragraph below it", () => {
    const below = (checked: boolean | null) =>
      page([
        list("b0", "-", [item("b0.0", "one"), item("b0.1", "two", [], checked)]),
        p("b1", "after"),
        list("b2", ".", [item("b2.0", "three")]),
      ]);

    it.each([
      ["a to-do", true, "page.toDo", { bulletList: ["one", "[x] two", "[ ] after"] }],
      ["a bullet", null, "page.toDo", { bulletList: ["one", "[ ] two", "[ ] after"] }],
      ["a to-do", true, "page.bulletedList", { bulletList: ["one", "two", "after"] }],
      ["a bullet", null, "page.bulletedList", { bulletList: ["one", "two", "after"] }],
    ] as const)("from %s (checked: %s), %s changes both", (_, checked, key, both) => {
      const shown = editing(below(checked));
      const before = shown.editor.state.doc;
      shown.editor.commands.setTextSelection({ from: shown.at("two"), to: shown.at("after") });
      runPageKey(shown.editor, key);
      expect(shown.shape()).toEqual([both, { orderedList: ["three"] }]);
      shown.editor.commands.undo();
      expect(shown.editor.state.doc.eq(before)).toBe(true);
    });

    it("the numbered key takes a to-do's box away, as it does in a list", () => {
      const shown = editing(below(true));
      shown.editor.commands.setTextSelection({ from: shown.at("two"), to: shown.at("after") });
      runPageKey(shown.editor, "page.numberedList");
      expect(JSON.stringify(shown.shape())).not.toContain("[x]");
      expect(shown.shape()).toEqual([
        { bulletList: ["one"] },
        { orderedList: ["two", "after", "three"] },
      ]);
    });

    it("the to-do key goes on into a numbered list", () => {
      const shown = editing(below(null));
      shown.editor.commands.setTextSelection({ from: shown.at("two"), to: shown.at("three") });
      runPageKey(shown.editor, "page.toDo");
      expect(shown.shape()).toEqual([{ bulletList: ["one", "[ ] two", "[ ] after", "[ ] three"] }]);
    });
  });

  describe("a selection of whole lists and the text beside them", () => {
    const ticks = () => list("b1", "-", [item("b1.0", "Bb"), item("b1.1", "Cc", [], true)]);
    const under = () =>
      list("b0", "-", [
        item("b0.0", "one", [list("b0.0.0", "-", [item("b0.0.0.0", "two", [], true)])]),
        item("b0.1", "three"),
      ]);
    const table = () =>
      block("b2", { type: "table", align: [null], rows: [[[text("cell")]]], editable: true });
    /** Presses `key` with the text from `from` to `to` selected, then checks one undo. */
    function pressed(blocks: PageBlock[], from: string, to: string, key: PageKeyCommand) {
      const shown = editing(page(blocks));
      const before = shown.editor.state.doc;
      shown.editor.commands.setTextSelection({ from: shown.at(from, true), to: shown.at(to) });
      runPageKey(shown.editor, key);
      const made = shown.shape();
      const { selection, doc } = shown.editor.state;
      expect(doc.textBetween(selection.from, selection.to, " ")).toMatch(
        new RegExp(`^${from}.*${to}$`),
      );
      shown.editor.commands.undo();
      expect(shown.editor.state.doc.eq(before)).toBe(true);
      return made;
    }

    it("the numbered key numbers the text and every selected item", () => {
      expect(pressed([p("b0", "Aa"), ticks()], "Aa", "Cc", "page.numberedList")).toEqual([
        { orderedList: ["Aa", "Bb", "Cc"] },
      ]);
      expect(pressed([p("b0", "Aa"), ticks()], "Aa", "Bb", "page.numberedList")).toEqual([
        { orderedList: ["Aa", "Bb"] },
        { bulletList: ["[x] Cc"] },
      ]);
    });

    it("the numbered key leaves the ticks of nested to-dos that get no number", () => {
      const done = item("b0.1", "three", [], true);
      const nested = { ...under(), children: [under().children[0]!, done] };
      expect(pressed([nested, p("b1", "after")], "one", "after", "page.numberedList")).toEqual([
        { orderedList: [["one", { bulletList: ["[x] two"] }], "three", "after"] },
      ]);
    });

    it("the bulleted key takes the boxes of a numbered list", () => {
      const numbers = list("b0", ".", [item("b0.0", "one", [], true), item("b0.1", "two")]);
      expect(pressed([numbers], "one", "two", "page.bulletedList")).toEqual([
        { bulletList: ["one", "two"] },
      ]);
    });

    it("the to-do key boxes nested items too, and keeps their ticks", () => {
      expect(pressed([under(), p("b1", "after")], "one", "after", "page.toDo")).toEqual([
        { bulletList: [["[ ] one", { bulletList: ["[x] two"] }], "[ ] three", "[ ] after"] },
      ]);
    });

    it("a list of the same kind right beside the selection takes the items in", () => {
      const three = list("b2", ".", [item("b2.0", "three")]);
      const blocks = [ticks(), p("b3", "after"), three];
      expect(pressed(blocks, "Cc", "after", "page.numberedList")).toEqual([
        { bulletList: ["Bb"] },
        { orderedList: ["Cc", "after", "three"] },
      ]);
    });

    it("the selected text comes out of a quote into the list, with a nested list beside it", () => {
      const quote = block("b1", { type: "quote" }, [p("b1.0", "said"), p("b1.1", "rest")]);
      expect(pressed([under(), quote], "one", "said", "page.toDo")).toEqual([
        { bulletList: [["[ ] one", { bulletList: ["[x] two"] }], "[ ] three", "[ ] said"] },
        "rest",
      ]);
    });

    it("the IDs stay: the first block's on the list, another list's on its first item", () => {
      const named = (id: string, of: PageBlock) => ({ ...of, id });
      const shown = editing(page([named("id-0", p("b0", "Aa")), named("id-1", ticks())]));
      shown.editor.commands.setTextSelection({ from: shown.at("Aa"), to: shown.at("Cc") });
      runPageKey(shown.editor, "page.toDo");
      const made = shown.editor.state.doc.child(0);
      expect(made.attrs.blockId).toBe("id-0");
      expect(made.children.map(({ attrs }) => attrs.blockId)).toEqual([null, "id-1", null]);
    });

    it("a table between them stays as it is", () => {
      const blocks = [p("b0", "Aa"), ticks(), table(), p("b3", "after")];
      expect(pressed(blocks, "Aa", "after", "page.toDo")).toEqual([
        { bulletList: ["[ ] Aa", "[ ] Bb", "[x] Cc"] },
        "cell",
        { bulletList: ["[ ] after"] },
      ]);
    });
  });

  it("a list with its own ID stays apart from the one above, also after undo", () => {
    const own = { ...list("b2", "-", [item("b2.0", "own")]), id: "id-1" };
    const shown = editing(page([p("b0", "before"), list("b1", "-", [item("b1.0", "one")]), own]));
    const before = shown.editor.state.doc;
    shown.editor.commands.setTextSelection(shown.at("before"));
    runPageKey(shown.editor, "page.bulletedList");
    expect(shown.shape()).toEqual([{ bulletList: ["before", "one"] }, { bulletList: ["own"] }]);
    shown.editor.commands.undo();
    expect(shown.editor.state.doc.eq(before)).toBe(true);
    shown.editor.commands.setTextSelection(shown.at("one"));
    shown.editor.view.dispatch(shown.editor.state.tr.insertText("Q"));
    expect(shown.editor.state.doc.childCount).toBe(3);
  });

  it("undo brings a deleted list back beside the one above it", () => {
    const own = { ...list("b1", "-", [item("b1.0", "own")]), id: "id-1" };
    const shown = editing(page([list("b0", "-", [item("b0.0", "one")]), own]));
    const { doc, tr } = shown.editor.state;
    shown.editor.view.dispatch(tr.delete(doc.child(0).nodeSize, doc.content.size));
    expect(shown.shape()).toEqual([{ bulletList: ["one"] }]);
    shown.editor.commands.undo();
    expect(shown.editor.state.doc.eq(doc)).toBe(true);
  });

  it("the whole page selected: the to-do key boxes every bullet", () => {
    const page = editing(mixed());
    page.editor.commands.selectAll();
    runPageKey(page.editor, "page.toDo");
    expect(page.shape()).toEqual([{ bulletList: ["[ ] plain", "[x] done", "[ ] todo"] }]);
  });

  it("Numbered list converts the whole list and To-do adds a checkbox to one item", () => {
    const page = editing(mixed());
    page.editor.commands.setTextSelection(page.at("done"));
    runPageKey(page.editor, "page.numberedList");
    expect(page.shape()).toEqual([{ orderedList: ["plain", "done", "[ ] todo"] }]);
    runPageKey(page.editor, "page.toDo");
    expect(page.shape()).toEqual([{ orderedList: ["plain", "[ ] done", "[ ] todo"] }]);
  });

  describe("keyboard shortcuts in a numbered list", () => {
    const numbers = () =>
      page([
        list("b0", ".", [
          item("b0.0", "one", [], true),
          item("b0.1", "two", [list("b0.1.0", "-", [item("b0.1.0.0", "sub", [], false)])]),
          item("b0.2", "three"),
        ]),
      ]);
    const sub = { bulletList: ["[ ] sub"] };
    it.each([
      ["page.toDo", "two", "two", [{ orderedList: ["[x] one", ["[ ] two", sub], "three"] }]],
      ["page.toDo", "one", "three", [{ orderedList: ["[x] one", ["[ ] two", sub], "[ ] three"] }]],
      ["page.toDo", "one", "one", ["one", { orderedList: [["two", sub], "three"] }]],
      ["page.numberedList", "one", "one", [{ orderedList: ["one", ["two", sub], "three"] }]],
      ["page.numberedList", "one", "three", [{ orderedList: ["one", ["two", sub], "three"] }]],
      [
        "page.numberedList",
        "three",
        "three",
        [{ orderedList: ["[x] one", ["two", sub]] }, "three"],
      ],
      ["page.bulletedList", "two", "two", [{ bulletList: ["[x] one", ["two", sub], "three"] }]],
      ["page.bulletedList", "one", "two", [{ bulletList: ["one", ["two", sub], "three"] }]],
    ] as const)("%s from %s to %s", (key, from, to, made) => {
      const shown = editing(numbers());
      const start = shown.editor.state.doc;
      shown.editor.commands.setTextSelection({ from: shown.at(from, true), to: shown.at(to) });
      runPageKey(shown.editor, key);
      expect(shown.shape()).toEqual(made);
      shown.editor.commands.undo();
      expect(shown.editor.state.doc.eq(start)).toBe(true);
    });

    it("Numbered list removes checkboxes when the selection starts above the numbered to-dos", () => {
      const { blocks } = numbers();
      const shown = editing(page([p("b9", "text"), ...blocks]));
      shown.editor.commands.setTextSelection({ from: shown.at("text", true), to: shown.at("one") });
      runPageKey(shown.editor, "page.numberedList");
      expect(shown.shape()).toEqual([{ orderedList: ["text", "one", ["two", sub], "three"] }]);
    });
  });

  describe("a selection from a nested list into the list around it, or back", () => {
    const lists = (outer: "." | "-", inner: "." | "-", checked: true | null) =>
      page([
        list("b0", outer, [
          item(
            "b0.0",
            "zero",
            [
              list("b0.0.1", inner, [
                item("b0.0.1.0", "one", [], checked),
                item("b0.0.1.1", "two", [], checked),
              ]),
            ],
            checked,
          ),
          item(
            "b0.1",
            "three",
            [list("b0.1.1", inner, [item("b0.1.1.0", "four", [], checked)])],
            checked,
          ),
          item("b0.2", "five", [], checked),
        ]),
      ]);
    const kind = { ".": "orderedList", "-": "bulletList" } as const;
    const pressed = (
      key: PageKeyCommand,
      document: PageDocument,
      from: string,
      to: string,
      backward = false,
    ) => {
      const shown = editing(document);
      const start = shown.editor.state.doc;
      const ends = [shown.at(from, true), shown.at(to)] as const;
      const [anchor, head] = backward ? [ends[1], ends[0]] : ends;
      const { tr } = shown.editor.state;
      shown.editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor, head)));
      const text = () => {
        const { doc, selection } = shown.editor.state;
        return doc.textBetween(selection.from, selection.to, "/");
      };
      const selected = text();
      runPageKey(shown.editor, key);
      const shape = shown.shape();
      expect(text()).toBe(selected);
      expect(shown.editor.state.selection.anchor > shown.editor.state.selection.head).toBe(
        backward,
      );
      shown.editor.commands.undo();
      expect(shown.editor.state.doc.eq(start)).toBe(true);
      return shape;
    };

    const pairs = [
      [".", "."],
      [".", "-"],
      ["-", "."],
      ["-", "-"],
    ] as const;
    describe.each(pairs)("outer %s and nested %s", (outer, inner) => {
      const around = kind[outer];
      const nestedIn = kind[inner];
      // Touching lists with the same marker become one.
      const rest =
        outer === inner
          ? [{ [around]: ["[x] four", "[x] five"] }]
          : [{ [nestedIn]: ["[x] four"] }, { [around]: ["[x] five"] }];

      it.each([false, true])(
        "To-do takes out the selected to-dos only, backward %s",
        (backward) => {
          const boxes = lists(outer, inner, true);
          expect(pressed("page.toDo", boxes, "one", "three", backward)).toEqual([
            { [around]: ["[x] zero", "[x] one", "[x] two"] },
            "three",
            ...rest,
          ]);
          expect(pressed("page.toDo", boxes, "two", "three", backward)).toEqual([
            { [around]: [["[x] zero", { [nestedIn]: ["[x] one"] }], "[x] two"] },
            "three",
            ...rest,
          ]);
          expect(pressed("page.toDo", boxes, "four", "five", backward)).toEqual([
            {
              [around]: [
                ["[x] zero", { [nestedIn]: ["[x] one", "[x] two"] }],
                "[x] three",
                "[x] four",
              ],
            },
            "five",
          ]);
        },
      );

      it("To-do on an item and the one nested in it moves the nested list with it", () => {
        expect(pressed("page.toDo", lists(outer, inner, true), "three", "four")).toEqual([
          { [around]: [["[x] zero", { [nestedIn]: ["[x] one", "[x] two"] }]] },
          "three",
          ...rest,
        ]);
      });
    });

    it.each([
      ["page.numberedList", "."],
      ["page.bulletedList", "-"],
    ] as const)("%s takes out only the selected items of its own kind", (key, mark) => {
      const list = kind[mark];
      expect(pressed(key, lists(mark, mark, null), "one", "three")).toEqual([
        { [list]: ["zero", "one", "two"] },
        "three",
        { [list]: ["four", "five"] },
      ]);
    });

    it.each([
      ["page.numberedList", "-", "."],
      ["page.numberedList", "-", "-"],
      ["page.bulletedList", ".", "-"],
      ["page.bulletedList", ".", "."],
    ] as const)("%s changes the outer %s list around a nested %s one", (key, outer, inner) => {
      const made = kind[outer === "-" ? "." : "-"];
      const same = [
        {
          [made]: [
            ["zero", { [kind[inner]]: ["one", "two"] }],
            ["three", { [kind[inner]]: ["four"] }],
            "five",
          ],
        },
      ];
      expect(pressed(key, lists(outer, inner, null), "one", "three")).toEqual(same);

      const ID = "01900000-0000-7000-8000-000000000abc";
      const withId = lists(outer, inner, null);
      withId.blocks[0]!.id = ID;
      const shown = editing(withId);
      shown.editor.commands.setTextSelection({
        from: shown.at("four", true),
        to: shown.at("five"),
      });
      runPageKey(shown.editor, key);
      expect(shown.editor.state.doc.firstChild!.attrs).toMatchObject({ key: "b0", blockId: ID });
      expect(pressed(key, lists(outer, inner, null), "zero", "three")).toEqual(same);
    });

    // An item with a nested list, then a second block of its own, then another item.
    const twoBlocks = (
      outer: "." | "-",
      inner: "." | "-",
      checked: boolean,
      last: PageBlock,
      own: true | null = checked ? true : null,
    ) => {
      const open = checked ? false : null;
      const nestedItems = [item("n0", "sub", [], open), item("n1", "next", [], open)];
      const first = item("i0", "one", [list("n", inner, nestedItems), last], own);
      return page([list("b0", outer, [first, item("i1", "end", [], open)])]);
    };
    const later = [
      ["paragraph", p("p", "more")],
      ["quote", block("q", { type: "quote" }, [p("p", "more")])],
      ["callout", block("q", { type: "callout", kind: "note", title: [] }, [p("p", "more")])],
    ] as const;

    describe.each(later)("into a later %s of the item around it", (_name, more) => {
      const ends = [
        ["sub", "more"],
        ["next", "end"],
        ["more", "end"],
      ] as const;

      it.each(pairs)("To-do gives that item its checkbox, %s %s", (outer, inner) => {
        const document = twoBlocks(outer, inner, true, more, null);
        const nestedItems = { [kind[inner]]: ["[ ] sub", "[ ] next"] };
        for (const [from, to] of ends) {
          for (const backward of [false, true]) {
            expect(pressed("page.toDo", document, from, to, backward)).toEqual([
              { [kind[outer]]: [["[ ] one", nestedItems, "more"], "[ ] end"] },
            ]);
          }
        }
      });

      it("Numbered list takes that item's checkbox and keeps its number", () => {
        const document = twoBlocks(".", ".", false, more, true);
        for (const [from, to] of ends) {
          for (const backward of [false, true]) {
            expect(pressed("page.numberedList", document, from, to, backward)).toEqual([
              { orderedList: [["one", { orderedList: ["sub", "next"] }, "more"], "end"] },
            ]);
          }
        }
      });
    });

    it.each(
      pairs.flatMap(([outer, inner]) => [
        ["page.toDo", outer, inner] as const,
        ...(outer === inner
          ? [[outer === "." ? "page.numberedList" : "page.bulletedList", outer, inner] as const]
          : []),
      ]),
    )(
      "%s takes out the outer item when its later paragraph, quote, or callout is selected, %s %s",
      (key, outer, inner) => {
        const boxes = key === "page.toDo";
        const box = boxes ? "[ ] " : "";
        const left = { [kind[inner]]: [`${box}sub`, `${box}next`] };
        const last = { [kind[outer]]: [`${box}end`] };
        for (const [, more] of later) {
          const document = twoBlocks(outer, inner, boxes, more);
          for (const backward of [false, true]) {
            const result = (from: string, to: string) => pressed(key, document, from, to, backward);
            expect(result("sub", "more")).toEqual(["one", left, "more", last]);
            expect(result("next", "end")).toEqual(["one", left, "more", "end"]);
          }
        }

        // With the whole list gone, its ID goes to the text of its first item.
        const ID = "01900000-0000-7000-8000-000000000abc";
        const withId = twoBlocks(outer, inner, boxes, p("p", "more"));
        withId.blocks[0]!.id = ID;
        const shown = editing(withId);
        shown.editor.commands.setTextSelection({
          from: shown.at("sub", true),
          to: shown.at("end"),
        });
        runPageKey(shown.editor, key);
        expect(shown.editor.state.doc.children.map(({ attrs }) => attrs.blockId)).toEqual([
          ID,
          null,
          null,
          null,
        ]);
      },
    );
  });

  it.each([
    ["page.numberedList", "-", "orderedList"],
    ["page.bulletedList", ".", "bulletList"],
  ] as const)("%s takes the boxes of the selected items only", (key, mark, made) => {
    const items = () => [
      item("b0.0", "one", [], true),
      item("b0.1", "two", [], true),
      item("b0.2", "three", [], false),
    ];
    const pressed = (from: string, to: string) => {
      const shown = editing(page([list("b0", mark, items())]));
      const start = shown.editor.state.doc;
      shown.editor.commands.setTextSelection({ from: shown.at(from, true), to: shown.at(to) });
      runPageKey(shown.editor, key);
      const shape = shown.shape();
      shown.editor.commands.undo();
      expect(shown.editor.state.doc.eq(start)).toBe(true);
      return shape;
    };
    expect(pressed("two", "two")).toEqual([{ [made]: ["[x] one", "two", "[ ] three"] }]);
    expect(pressed("two", "three")).toEqual([{ [made]: ["[x] one", "two", "three"] }]);
  });

  it("Enter starts an item of the same kind, with an empty box", () => {
    const page = editing(mixed());
    page.press("Enter", page.at("plain"));
    page.press("Enter", page.at("do", true));
    expect(page.shape()).toEqual([{ bulletList: ["plain", "", "[ ] ", "[x] done", "[ ] todo"] }]);
    page.press("Enter", page.at("ne", true));
    expect(page.shape()).toEqual([
      { bulletList: ["plain", "", "[ ] ", "[x] do", "[ ] ne", "[ ] todo"] },
    ]);
  });

  it("Tab and Shift+Tab move a to-do under a bullet and back, keeping its box", () => {
    const page = editing(mixed());
    page.press("Tab", page.at("done"));
    expect(page.shape()).toEqual([
      { bulletList: [["plain", { bulletList: ["[x] done"] }], "[ ] todo"] },
    ]);
    page.press("Shift-Tab");
    expect(page.shape()).toEqual([{ bulletList: mixedShape }]);
  });

  it("Enter in an empty last item of a nested list goes out as the kind the list around it has", () => {
    const shown = editing(
      page([
        list("b0", "-", [
          item("b0.0", "task", [list("b0.0.0", "-", [item("b0.0.0.0", "bullet")])], true),
        ]),
        list("b1", "+", [
          item("b1.0", "plain", [list("b1.0.0", "-", [item("b1.0.0.0", "box", [], true)])]),
        ]),
      ]),
    );
    for (const words of ["bullet", "box"]) {
      shown.press("Enter", shown.at(words));
      shown.press("Enter");
    }
    expect(shown.shape()).toEqual([
      { bulletList: [["[x] task", { bulletList: ["bullet"] }], "[ ] "] },
      { bulletList: [["plain", { bulletList: ["[x] box"] }], ""] },
    ]);
  });

  it("Enter in an empty item in the middle of a nested list gives no item a box", () => {
    const shown = editing(
      page([
        list("b0", "-", [
          item(
            "b0.0",
            "task",
            [list("b0.0.0", "-", [item("k0", "first"), item("k1", "second")])],
            true,
          ),
        ]),
      ]),
    );
    shown.press("Enter", shown.at("first"));
    shown.press("Enter");
    expect(shown.editor.view.dom.querySelectorAll("input[type=checkbox]")).toHaveLength(1);
    expect(shown.editor.state.doc.textContent).toBe("taskfirstsecond");
  });

  it("Backspace at the start of a to-do takes it out of the list, as text", () => {
    const page = editing(mixed());
    page.press("Backspace", page.at("todo", true));
    expect(page.shape()).toEqual([{ bulletList: ["plain", "[x] done"] }, "todo"]);
  });

  it("a numbered list shows its boxes too, and one ticks", () => {
    const shown = editing(
      page([list("b0", ".", [item("b0.0", "one", [], false), item("b0.1", "two")])]),
    );
    const box = shown.editor.view.dom.querySelector<HTMLInputElement>("ol > li input");
    if (box === null) throw new Error("No box");
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    expect(shown.shape()).toEqual([{ orderedList: ["[x] one", "two"] }]);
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
