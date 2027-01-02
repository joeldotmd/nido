import { EditorState, TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blocksAt,
  blocksAtCursor,
  canMoveBlocksTo,
  changeBlocks,
  deleteBlocks,
  duplicateBlocks,
  moveBlocks,
  moveBlocksTo,
  type Blocks,
} from "./block-actions";
import { keptPairs, markPairs } from "./kept-pairs";
import { PageKeys } from "./page-keys";
import { pageExtensions } from "./page-schema";
import { FROM_CORE, PageTyping } from "./page-typing";

const ID = "01900000-0000-7000-8000-00000000000a";
const text = (words: string): JSONContent => ({ type: "text", text: words });
let keys = 0;
/** A block as read from the file, with a key and an ID. */
const block = (type: string, content: JSONContent[], attrs = {}): JSONContent => ({
  type,
  attrs: { key: `b${(keys += 1)}`, blockId: ID, ...attrs },
  content,
});
const p = (words: string) => block("paragraph", words === "" ? [] : [text(words)]);
const li = (words: string, ...more: JSONContent[]) => block("listItem", [p(words), ...more]);
const ul = (...items: JSONContent[]) => block("bulletList", items, { marker: "-" });
const quote = (...blocks: JSONContent[]) => block("blockquote", blocks);
const callout = (title: string, ...blocks: JSONContent[]) =>
  block("callout", [{ type: "calloutTitle", content: [text(title)] }, ...blocks]);
const table = (words: string, attrs = {}) =>
  block(
    "table",
    [
      {
        type: "tableRow",
        content: [
          { type: "tableHeader", content: [{ type: "paragraph", content: [text(words)] }] },
        ],
      },
    ],
    attrs,
  );

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(...content: JSONContent[]) {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [...pageExtensions(), PageTyping, PageKeys],
    content: { type: "doc", content },
    enableInputRules: false,
    enablePasteRules: false,
  });
  const shown = editor;
  const at = (words: string) => {
    let found = -1;
    shown.state.doc.descendants((node, position) => {
      if (found < 0 && node.isText && node.text?.includes(words)) {
        found = position + node.text.indexOf(words);
      }
      return found < 0;
    });
    if (found < 0) throw new Error(`No "${words}"`);
    return found;
  };
  return {
    editor: shown,
    /** Puts the cursor before `words`, or selects from there to the start of `to`. */
    cursor(words: string, to = words) {
      const { state, view } = shown;
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at(words), at(to))));
    },
    /** The text right after the cursor. */
    after: () => {
      const { $head } = shown.state.selection;
      return $head.parent.textContent.slice($head.parentOffset);
    },
    up: () => changeBlocks(shown, (state, blocks) => moveBlocks(state, blocks, "up")),
    down: () => changeBlocks(shown, (state, blocks) => moveBlocks(state, blocks, "down")),
    duplicate: () => changeBlocks(shown, duplicateBlocks),
    remove: () => changeBlocks(shown, deleteBlocks),
    /** Show each block's text and preserve the nesting of lists, quotes, and callouts. */
    page: () => shown.state.doc.children.map(shape),
  };
}

type Node = Editor["state"]["doc"];
type Shape = string | { [type: string]: Shape[] };
const shape = (node: Node): Shape =>
  node.isTextblock || node.type.name === "table"
    ? node.textContent
    : { [node.type.name]: node.children.map(shape) };

describe("the block with the cursor", () => {
  const reached = (words: string, to?: string) => {
    const page = editing(
      p("one"),
      ul(li("item", ul(li("nested"))), li("last")),
      quote(p("quoted"), ul(li("deep"))),
      callout("title", p("inside"), p("also")),
      table("cell"),
    );
    page.cursor(words, to);
    const blocks = blocksAtCursor(page.editor.state);
    return blocks && page.editor.state.doc.slice(blocks.from, blocks.to).content.content.map(shape);
  };

  it("is the item in a list, with what's under it", () => {
    expect(reached("last")).toEqual([{ listItem: ["last"] }]);
    expect(reached("nested")).toEqual([{ listItem: ["nested"] }]);
    expect(reached("item")).toEqual([
      { listItem: ["item", { bulletList: [{ listItem: ["nested"] }] }] },
    ]);
  });

  it("is the whole quote or table, and in a callout the block inside or, in its title, all", () => {
    expect(reached("deep")).toHaveLength(1);
    expect(reached("deep")?.[0]).toHaveProperty("blockquote");
    expect(reached("cell")).toEqual(["cell"]);
    expect(reached("inside")).toEqual(["inside"]);
    expect(reached("title")?.[0]).toHaveProperty("callout");
  });

  it("is every neighbouring block a selection reaches", () => {
    expect(reached("inside", "also")).toEqual(["inside", "also"]);
    expect(reached("nested", "last")).toHaveLength(2);
    expect(reached("one", "last")).toHaveLength(2);
  });
});

describe("moving blocks", () => {
  it("passes one block at a time, a whole list too, and stops at the page's ends", () => {
    const page = editing(p("a"), ul(li("x"), li("y")), p("moving"));
    page.cursor("moving");
    expect(page.down()).toBe(false);
    expect(page.up()).toBe(true);
    expect(page.page()).toEqual([
      "a",
      "moving",
      { bulletList: [{ listItem: ["x"] }, { listItem: ["y"] }] },
    ]);
    expect(page.after()).toBe("moving");
    expect(page.up()).toBe(true);
    expect(page.up()).toBe(false);
    expect(page.page()[0]).toBe("moving");
  });

  it("keeps the block's key and ID, and undoes in one step", () => {
    const page = editing(p("a"), p("b"));
    const before = page.editor.state.doc;
    page.cursor("b");
    page.up();
    expect(page.editor.state.doc.child(0).eq(before.child(1))).toBe(true);
    page.editor.commands.undo();
    expect(page.editor.state.doc.eq(before)).toBe(true);
  });

  it("moves to any place between the page's blocks, and nowhere else", () => {
    const start = ["a", "b", { bulletList: [{ listItem: ["x"] }] }, "c"];
    const places = [0, 3, 6, 13, 16];
    const pages = [
      ["b", "a", ...start.slice(2)],
      null,
      null,
      ["a", start[2], "b", "c"],
      ["a", start[2], "c", "b"],
    ];
    places.forEach((place, index) => {
      const page = editing(p("a"), p("b"), ul(li("x")), p("c"));
      const { state } = page.editor;
      const to = (at: number) => (now: typeof state, blocks: Blocks) =>
        moveBlocksTo(now, blocks, at);
      const b = blocksAt(state, 3)!;
      expect(changeBlocks(page.editor, to(place), b)).toBe(pages[index] !== null);
      expect(page.page()).toEqual(pages[index] ?? start);
      if (pages[index] !== null)
        expect(page.editor.state.selection.$head.parent.textContent).toBe("b");
      page.editor.commands.undo();
      expect(page.page()).toEqual(start);
      // In the list, and in its item.
      for (const inside of [7, 8]) expect(moveBlocksTo(page.editor.state, b, inside)).toBeNull();
      editor?.destroy();
    });
  });

  it("says where a block can go without building the move", () => {
    const { state } = editing(p("a"), p("b"), ul(li("x")), p("c")).editor;
    const b = blocksAt(state, 3)!;
    const build = vi.spyOn(EditorState.prototype, "tr", "get");
    const places = Array.from({ length: state.doc.content.size + 1 }, (_, place) => place);
    const open = places.filter((place) => canMoveBlocksTo(state, b, place));
    expect(build).not.toHaveBeenCalled();
    build.mockRestore();
    expect(open).toEqual([0, 13, 16]);
  });

  it("moves an item in its own list only", () => {
    const page = editing(p("above"), ul(li("x", ul(li("in"))), li("y")), p("below"));
    page.cursor("in");
    expect([page.up(), page.down()]).toEqual([false, false]);
    page.cursor("x");
    expect([page.up(), page.down(), page.down()]).toEqual([false, true, false]);
    expect(page.page()[1]).toEqual({
      bulletList: [
        { listItem: ["y"] },
        { listItem: ["x", { bulletList: [{ listItem: ["in"] }] }] },
      ],
    });
  });

  it("keeps a callout's title first", () => {
    const page = editing(callout("title", p("one"), p("two")));
    page.cursor("two");
    expect([page.up(), page.up()]).toEqual([true, false]);
    expect(page.page()).toEqual([{ callout: ["title", "two", "one"] }]);
  });

  it("moves several neighbours together, and keeps them selected", () => {
    const page = editing(p("a"), p("b"), p("c"), p("d"));
    page.cursor("b", "c");
    page.down();
    expect(page.page()).toEqual(["a", "d", "b", "c"]);
    const { from, to } = page.editor.state.selection;
    expect(page.editor.state.doc.textBetween(from, to + 1, "|")).toBe("b|c");
    page.up();
    page.up();
    expect(page.page()).toEqual(["b", "c", "a", "d"]);
  });

  it("moves a table past one that looks the same, also one that can't be saved by cell", () => {
    const [first, second] = [table("same", { key: null }), table("same", { editable: false })];
    const page = editing(first, second, p("end"));
    page.cursor("same");
    expect(page.down()).toBe(true);
    expect(page.editor.state.doc.children.map(({ attrs }) => attrs.editable)).toEqual([
      false,
      true,
      undefined,
    ]);
  });

  it("joins two lists that end up touching, and undo splits them again", () => {
    const page = editing(ul(li("x")), p("between"), ul(li("y")));
    page.cursor("between");
    page.up();
    expect(page.page()).toEqual([
      "between",
      { bulletList: [{ listItem: ["x"] }, { listItem: ["y"] }] },
    ]);
    expect(page.after()).toBe("between");
    page.editor.commands.undo();
    expect(page.page()).toHaveLength(3);
  });

  it("passes a pair with two edits whole, and leaves the pair's own blocks where they are", () => {
    const page = editing(p("a"), p("theirs"), p("mine"), p("z"));
    page.editor.registerPlugin(keptPairs({ bringIntoView: () => {} }));
    const { state, view } = page.editor;
    const places = [{ theirs: [3], mine: [11] }];
    view.dispatch(markPairs(state.tr, places).setMeta(FROM_CORE, true));
    page.cursor("mine");
    expect([page.up(), page.down(), page.duplicate()]).toEqual([false, false, false]);
    expect(changeBlocks(page.editor, deleteBlocks)).toBe(false);
    page.cursor("z");
    const z = blocksAtCursor(page.editor.state)!;
    expect(moveBlocksTo(page.editor.state, z, 11)).toBeNull();
    page.up();
    expect(page.page()).toEqual(["a", "z", "theirs", "mine"]);
    page.down();
    expect(page.page()).toEqual(["a", "theirs", "mine", "z"]);
  });
});

describe("duplicating blocks", () => {
  it("adds a new block right below, without the ID, and puts the cursor in it", () => {
    const page = editing(ul(li("x", ul(li("in"))), li("y")));
    page.cursor("in");
    page.cursor("x");
    page.duplicate();
    const list = page.editor.state.doc.child(0);
    expect(list.children.map(({ textContent }) => textContent)).toEqual(["xin", "xin", "y"]);
    const carried: unknown[] = [];
    list.child(1).descendants(({ attrs }) => void carried.push(attrs.key, attrs.blockId));
    expect([list.child(1).attrs.key, list.child(1).attrs.blockId, ...carried]).toEqual(
      expect.not.arrayContaining([expect.any(String)]),
    );
    expect(page.editor.state.selection.$head.index(1)).toBe(1);
  });

  it("copies several neighbours below the last one, in one undo step", () => {
    const page = editing(p("a"), p("b"), p("c"));
    page.cursor("a", "b");
    page.duplicate();
    expect(page.page()).toEqual(["a", "b", "a", "b", "c"]);
    page.editor.commands.undo();
    expect(page.page()).toEqual(["a", "b", "c"]);
  });

  it("leaves the ID line out of a table that's saved as its text", () => {
    const exact = `<!-- nido:block-id=${ID} -->\n  | a |\n  | - |`;
    const page = editing(table("a", { editable: false, exact, front: "  " }));
    page.cursor("a");
    page.duplicate();
    expect(page.editor.state.doc.child(1).attrs.exact).toBe("| a |\n  | - |");
  });
});

describe("deleting blocks", () => {
  it("removes neighbours, and the cursor goes to the block after them", () => {
    const page = editing(p("a"), p("b"), p("c"));
    page.cursor("a", "b");
    page.remove();
    expect(page.page()).toEqual(["c"]);
    expect(page.after()).toBe("c");
  });

  it("removes the list left empty, up to the item around it", () => {
    const page = editing(ul(li("x", ul(li("in")))));
    page.cursor("in");
    page.remove();
    expect(page.page()).toEqual([{ bulletList: [{ listItem: ["x"] }] }]);
    page.remove();
    expect(page.page()).toEqual([""]);
  });

  it("removes the quote left empty", () => {
    const page = editing(p("a"), quote(p("q")));
    const inQuote: Blocks = { from: 4, to: 7 };
    changeBlocks(page.editor, deleteBlocks, inQuote);
    expect(page.page()).toEqual(["a"]);
  });

  it("leaves an empty line in a callout without a title", () => {
    const page = editing(block("callout", [p("one")]));
    page.cursor("one");
    page.remove();
    expect(page.page()).toEqual([{ callout: [""] }]);
  });

  it("keeps a callout with only its title", () => {
    const page = editing(callout("title", p("one")));
    page.cursor("one");
    page.remove();
    expect(page.page()).toEqual([{ callout: ["title"] }]);
  });
});

describe("the block at a place", () => {
  it("is the item for its text, the whole quote, the block in a callout, and the table", () => {
    const { editor: shown } = editing(
      ul(li("item", ul(li("nested")))),
      quote(p("quoted")),
      callout("title", p("inside")),
      table("cell"),
    );
    const { doc } = shown.state;
    const read: string[] = [];
    doc.descendants((node, position) => {
      const blocks = node.isBlock ? blocksAt(shown.state, position) : null;
      if (blocks === null) return;
      const found = doc.nodeAt(blocks.from);
      expect(blocks.to).toBe(blocks.from + (found?.nodeSize ?? 0));
      read.push(`${node.type.name}: ${found?.type.name} ${found?.textContent}`);
    });
    expect(read).toEqual([
      "bulletList: bulletList itemnested",
      "listItem: listItem itemnested",
      "paragraph: listItem itemnested",
      "bulletList: listItem itemnested",
      "listItem: listItem nested",
      "paragraph: listItem nested",
      "blockquote: blockquote quoted",
      "paragraph: blockquote quoted",
      "callout: callout titleinside",
      "calloutTitle: callout titleinside",
      "paragraph: paragraph inside",
      "table: table cell",
      "tableRow: table cell",
      "tableHeader: table cell",
      "paragraph: table cell",
    ]);
  });

  it("changes with the cursor anywhere, which then goes into it, and undoes in one step", () => {
    const actions = [
      { act: moveBlocks, page: ["two", "one", "three"], place: 0 },
      { act: duplicateBlocks, page: ["one", "one", "two", "three"], place: 0 },
    ];
    for (const { act, page: expected, place } of actions) {
      for (const from of ["one", "three"]) {
        const page = editing(p("one"), p("two"), p("three"));
        page.cursor(from);
        page.editor.commands.setTextSelection(page.editor.state.selection.from + 3);
        const blocks = blocksAt(page.editor.state, place);
        changeBlocks(page.editor, (state, at) => act(state, at, "down"), blocks);
        expect(page.page()).toEqual(expected);
        const { $head } = page.editor.state.selection;
        expect($head.parent.textContent).toBe("one");
        expect($head.index(0)).toBe(1);
        page.editor.commands.undo();
        expect(page.page()).toEqual(["one", "two", "three"]);
        editor?.destroy();
      }
    }
  });
});
