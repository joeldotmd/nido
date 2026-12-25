import { readFileSync } from "node:fs";
import path from "node:path";
import { closeHistory, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blocksWithKeys,
  highlight,
  HIGHLIGHT_MS,
  outsideChanges,
  outsidePairs,
  outsideChangesKey,
  replaceChanged,
  rowsReported,
} from "./outside-changes";
import { pageExtensions } from "./page-schema";

const p = (key: string, text: string): JSONContent => ({
  type: "paragraph",
  attrs: { key },
  content: [{ type: "text", text }],
});
const item = (key: string, text: string): JSONContent => ({
  type: "listItem",
  attrs: { key },
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const bullets = (key: string, ...items: JSONContent[]): JSONContent => ({
  type: "bulletList",
  attrs: { key, marker: "-" },
  content: items,
});
/** An item over items of its own. */
const parent = (key: string, text: string, ...items: JSONContent[]): JSONContent => ({
  type: "listItem",
  attrs: { key },
  content: [
    { type: "paragraph", content: [{ type: "text", text }] },
    bullets(`${key}.0`, ...items),
  ],
});
/** A table of `rows`, the first its header, read from `exact`. */
const table = (key: string, exact: string, ...rows: string[][]): JSONContent => ({
  type: "table",
  attrs: { key, exact },
  content: rows.map((cells, index) => ({
    type: "tableRow",
    content: cells.map((text) => ({
      type: index === 0 ? "tableHeader" : "tableCell",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    })),
  })),
});
const docOf = (...blocks: JSONContent[]): JSONContent => ({ type: "doc", content: blocks });

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  vi.useRealTimers();
});

/** A Page showing `blocks`, the cursor after `at`'s text, with the highlight's plugin. */
function showing(at: string, ...blocks: JSONContent[]) {
  editor = new Editor({ extensions: pageExtensions(), content: docOf(...blocks) });
  editor.registerPlugin(outsideChanges());
  const { view } = editor;
  let end = 0;
  view.state.doc.descendants((node, position) => {
    if (node.isTextblock && node.textContent === at) end = position + 1 + node.content.size;
    return true;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
  return view;
}

type View = ReturnType<typeof showing>;

/** Takes `blocks` as Core's document, as the Page does, and gives the places that came in. */
function take(view: View, ...blocks: JSONContent[]): number[] | null {
  const next = view.state.schema.nodeFromJSON(docOf(...blocks));
  const transaction = view.state.tr;
  const came = replaceChanged(transaction, next);
  if (came !== null) highlight(transaction, came);
  view.dispatch(transaction.setMeta("addToHistory", false));
  return came;
}

/** Where the cursor is: its block's text and the offset in it. */
const cursor = (view: View) => {
  const { $head } = view.state.selection;
  return [$head.parent.textContent, $head.parentOffset];
};

/** The text of each highlighted block. */
const highlighted = (view: View) =>
  (outsideChangesKey.getState(view.state)?.find() ?? []).map(
    (decoration) => view.state.doc.nodeAt(decoration.from)!.textContent,
  );

const blocks = (doc: ProseMirrorNode) => {
  const found: ProseMirrorNode[] = [];
  doc.forEach((node) => found.push(node));
  return found;
};

describe("a change made elsewhere", () => {
  it("above the cursor's block: only that block is replaced, and the cursor stays", () => {
    const view = showing("Mine.", p("b0", "First."), p("b1", "Mine."), p("b2", "Last."));
    const [, mine, last] = blocks(view.state.doc);
    take(view, p("b0", "First, changed."), p("b1", "Mine."), p("b2", "Last."));
    expect(view.state.doc.textContent).toBe("First, changed.Mine.Last.");
    expect(blocks(view.state.doc)[1]).toBe(mine);
    expect(blocks(view.state.doc)[2]).toBe(last);
    expect(cursor(view)).toEqual(["Mine.", 5]);
    expect(highlighted(view)).toEqual(["First, changed."]);
  });

  it("below it, and a block added above: the blocks that stay take their new keys", () => {
    const view = showing("Mine.", p("b0", "Mine."), p("b1", "Last."));
    take(view, p("b0", "New."), p("b1", "Mine."), p("b2", "Last, changed."));
    expect(view.state.doc.textContent).toBe("New.Mine.Last, changed.");
    expect(blocks(view.state.doc).map((block) => block.attrs.key)).toEqual(["b0", "b1", "b2"]);
    expect(cursor(view)).toEqual(["Mine.", 5]);
    expect(highlighted(view)).toEqual(["New.", "Last, changed."]);
  });

  it("inside the cursor's block: the cursor goes back in at its offset", () => {
    const view = showing("Mine.", p("b0", "First."), p("b1", "Mine."));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 11)));
    expect(cursor(view)).toEqual(["Mine.", 2]);
    take(view, p("b0", "First."), p("b1", "Mine, theirs."));
    expect(cursor(view)).toEqual(["Mine, theirs.", 2]);
    expect(highlighted(view)).toEqual(["Mine, theirs."]);
  });

  it("in one list item: only that item is replaced and highlighted", () => {
    const view = showing("one", bullets("b0", item("b0.0", "one"), item("b0.1", "two")));
    const [one] = blocks(view.state.doc.firstChild!);
    take(view, bullets("b0", item("b0.0", "one"), item("b0.1", "two, changed")));
    expect(view.state.doc.firstChild!.firstChild).toBe(one);
    expect(highlighted(view)).toEqual(["two, changed"]);
    expect(cursor(view)).toEqual(["one", 3]);
  });

  it("in a list right after another changed block: still only the item", () => {
    const view = showing(
      "Mine.",
      p("b0", "Mine."),
      p("b1", "Above."),
      bullets("b2", item("b2.0", "one")),
    );
    take(
      view,
      p("b0", "Mine."),
      p("b1", "Above, changed."),
      bullets("b2", item("b2.0", "one, changed")),
    );
    expect(highlighted(view)).toEqual(["Above, changed.", "one, changed"]);
    expect(view.state.doc.child(2).type.name).toBe("bulletList");
    expect(view.state.doc.child(2).attrs.key).toBe("b2");
  });

  it("a block removed elsewhere goes, with nothing highlighted", () => {
    const view = showing("Mine.", p("b0", "Gone."), p("b1", "Mine."));
    take(view, p("b0", "Mine."));
    expect(view.state.doc.textContent).toBe("Mine.");
    expect(highlighted(view)).toEqual([]);
    expect(cursor(view)).toEqual(["Mine.", 5]);
  });

  it("nothing changed: nothing is replaced or highlighted", () => {
    const view = showing("Mine.", p("b0", "Mine."));
    const doc = view.state.doc;
    expect(take(view, p("b0", "Mine."))).toEqual([]);
    expect(view.state.doc).toBe(doc);
    expect(highlighted(view)).toEqual([]);
  });

  it("undo afterward undoes only my edits; one in a block replaced drops out", () => {
    const view = showing("Mine.", p("b0", "Theirs."), p("b1", "Mine."));
    view.dispatch(view.state.tr.insertText(" Lost.", 8));
    view.dispatch(closeHistory(view.state.tr));
    view.dispatch(view.state.tr.insertText(" Typed.", view.state.doc.content.size - 1));
    take(view, p("b0", "Theirs, changed."), p("b1", "Mine. Typed."));
    expect(view.state.doc.textContent).toBe("Theirs, changed.Mine. Typed.");
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.textContent).toBe("Theirs, changed.Mine.");
    undo(view.state, view.dispatch);
    expect(view.state.doc.textContent).toBe("Theirs, changed.Mine.");
  });
});

describe("the cursor in a block replaced with others", () => {
  it("stays in its own block when the block before it changed too", () => {
    const view = showing("Second.", p("b0", "First."), p("b1", "Second."), p("b2", "Third."));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 12)));
    expect(cursor(view)).toEqual(["Second.", 3]);
    take(view, p("b0", "First, changed."), p("b1", "Second, changed."), p("b2", "Third."));
    expect(cursor(view)).toEqual(["Second, changed.", 3]);
  });

  it("stays in its item when a nested item beside it changed", () => {
    const view = showing(
      "mine",
      bullets("b0", parent("b0.0", "top", item("x0", "mine"), item("x1", "theirs"))),
    );
    take(
      view,
      bullets("b0", parent("b0.0", "top", item("x0", "mine"), item("x1", "theirs, changed"))),
    );
    expect(cursor(view)).toEqual(["mine", 4]);
    expect(highlighted(view)).toEqual(["theirs, changed"]);
  });

  it("stays in its item when the list's marker changed", () => {
    const view = showing("two", bullets("b0", item("b0.0", "one"), item("b0.1", "two")));
    const changed = bullets("b0", item("b0.0", "one"), item("b0.1", "two"));
    changed.attrs = { key: "b0", marker: "*" };
    take(view, changed);
    expect(cursor(view)).toEqual(["two", 3]);
  });
});

describe("the highlight", () => {
  it("on an item's own line over items of its own is on that line alone", () => {
    const view = showing(
      "x",
      p("p0", "x"),
      bullets("b0", parent("b0.0", "top", item("y0", "under"))),
    );
    take(view, p("p0", "x"), bullets("b0", parent("b0.0", "top, changed", item("y0", "under"))));
    const [decoration] = outsideChangesKey.getState(view.state)!.find();
    expect(view.state.doc.nodeAt(decoration!.from)!.type.name).toBe("paragraph");
    expect(highlighted(view)).toEqual(["top, changed"]);
  });

  it("on an item's only line is on the item, its marker inside", () => {
    const view = showing("x", p("p0", "x"), bullets("b0", item("b0.0", "one")));
    take(view, p("p0", "x"), bullets("b0", item("b0.0", "one, changed")));
    const [decoration] = outsideChangesKey.getState(view.state)!.find();
    expect(view.state.doc.nodeAt(decoration!.from)!.type.name).toBe("listItem");
  });

  it("lasts as long as the styles' highlight token says", () => {
    const tokens = readFileSync(
      path.join(import.meta.dirname, "../../../../../../packages/ui/src/tokens.css"),
      "utf8",
    );
    const seconds = /--motion-duration-highlight:\s*([\d.]+)s;/.exec(tokens)?.[1];
    expect(Number(seconds) * 1000).toBe(HIGHLIGHT_MS);
  });

  it("shows for HIGHLIGHT_MS, then goes", () => {
    vi.useFakeTimers();
    const view = showing("Mine.", p("b0", "First."), p("b1", "Mine."));
    take(view, p("b0", "First, changed."), p("b1", "Mine."));
    vi.advanceTimersByTime(1000);
    expect(highlighted(view)).toEqual(["First, changed."]);
    vi.advanceTimersByTime(HIGHLIGHT_MS - 1001);
    expect(highlighted(view)).toEqual(["First, changed."]);
    vi.advanceTimersByTime(1);
    expect(highlighted(view)).toEqual([]);
  });

  it("follows its block as typing goes on above it", () => {
    const view = showing("Mine.", p("b0", "Mine."), p("b1", "Theirs."));
    take(view, p("b0", "Mine."), p("b1", "Theirs, changed."));
    view.dispatch(view.state.tr.insertText(" More."));
    expect(highlighted(view)).toEqual(["Theirs, changed."]);
  });

  it("is on the blocks a save kept, found by their keys", () => {
    const view = showing("Mine.", p("b0", "Kept."), p("b1", "Mine."));
    const places = blocksWithKeys(view.state.doc, new Set(["b0"]));
    view.dispatch(highlight(view.state.tr, places));
    expect(highlighted(view)).toEqual(["Kept."]);
  });
});

describe("a change made elsewhere in a table", () => {
  const head = ["Item", "Who"];
  const dinner = ["Dinner", "Ana"];
  const tram = ["Tram", "Sam"];
  const rowsOf = (view: View) => blocks(view.state.doc.firstChild!);

  it("in another row: only that row is replaced and highlighted, and the cursor stays in its cell", () => {
    const view = showing("Ana", table("b0", "old", head, dinner, tram));
    const [header, mine] = rowsOf(view);
    take(view, table("b0", "new", head, dinner, ["Tram passes", "Sam"]));
    expect(rowsOf(view)[0]).toBe(header);
    expect(rowsOf(view)[1]).toBe(mine);
    expect(cursor(view)).toEqual(["Ana", 3]);
    expect(highlighted(view)).toEqual(["Tram passesSam"]);
    const [decoration] = outsideChangesKey.getState(view.state)!.find();
    expect(view.state.doc.nodeAt(decoration!.from)!.type.name).toBe("tableRow");
    expect(view.state.doc.firstChild!.attrs.exact).toBe("new");
  });

  it("a row added: only it is highlighted", () => {
    const view = showing("Ana", table("b0", "old", head, dinner));
    take(view, table("b0", "new", head, dinner, tram));
    expect(cursor(view)).toEqual(["Ana", 3]);
    expect(highlighted(view)).toEqual(["TramSam"]);
  });

  it("in the cursor's own row: the cursor goes back into its cell at its offset", () => {
    const view = showing("Ana", table("b0", "old", head, dinner, tram));
    take(view, table("b0", "new", head, ["Supper", "Ana"], tram));
    expect(cursor(view)).toEqual(["Ana", 3]);
    expect(highlighted(view)).toEqual(["SupperAna"]);
  });

  it("only lined up again, its text the same: nothing is replaced or highlighted", () => {
    const view = showing("Ana", table("b0", "old", head, dinner));
    const before = view.state.doc.firstChild!.firstChild;
    take(view, table("b0", "lined up", head, dinner));
    expect(view.state.doc.firstChild!.firstChild).toBe(before);
    expect(view.state.doc.firstChild!.attrs.exact).toBe("lined up");
    expect(highlighted(view)).toEqual([]);
  });
});

describe("the rows of a table a save merged row by row", () => {
  it("are found by the table's key and their place, the header being row 0", () => {
    const view = showing(
      "x",
      p("b0", "x"),
      table("b1", "t", ["Item"], ["Dinner, theirs"], ["Dinner, mine"], ["Tram"], ["Kept"]),
    );
    const found = rowsReported(view.state.doc, [
      {
        table: "b1",
        rows: [
          { kind: "kept-both", theirs: 1, mine: 2 },
          { kind: "kept", row: 3 },
          { kind: "kept-against-delete", row: 4 },
        ],
      },
      { table: "b9", rows: [{ kind: "kept", row: 1 }] },
    ]);
    const text = (at: number) => view.state.doc.nodeAt(at)!.textContent;
    expect(found.pairs.map(({ theirs, mine }) => [theirs.map(text), mine.map(text)])).toEqual([
      [["Dinner, theirs"], ["Dinner, mine"]],
    ]);
    expect(found.kept.map(text)).toEqual(["Tram", "Kept"]);
  });
});

describe("the places a save highlights, beside its kept pairs", () => {
  it("leave out a pair's blocks and every row or block inside one", () => {
    const view = showing(
      "x",
      p("b0", "Changed"),
      table("b1", "t", ["Price"], ["Dinner"]),
      table("b2", "t", ["Amount"], ["Dinner"]),
    );
    const { doc } = view.state;
    const at = (text: string, type: string) => {
      let found = -1;
      doc.descendants((node, position) => {
        if (found < 0 && node.type.name === type && node.textContent === text) found = position;
        return true;
      });
      return found;
    };
    const theirs = at("PriceDinner", "table");
    const mine = at("AmountDinner", "table");
    const places = [at("Changed", "paragraph"), theirs, at("Price", "tableRow"), mine];
    expect(outsidePairs(doc, places, [{ theirs: [theirs], mine: [mine] }])).toEqual([
      at("Changed", "paragraph"),
    ]);
  });
});
