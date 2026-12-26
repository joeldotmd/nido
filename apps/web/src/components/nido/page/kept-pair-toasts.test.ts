import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { watchPairToasts, type PairToastOptions } from "./kept-pair-toasts";
import { keptPairs, keptPairsKey, markPairs, pairsOf } from "./kept-pairs";
import { blocksWithKeys, rowsReported } from "./outside-changes";
import { pageExtensions } from "./page-schema";
import { FROM_CORE } from "./page-typing";
import {
  BOTH_VERSIONS_SAVED,
  EDITED_ELSEWHERE,
  KEEP_MY_EDIT,
  KEEP_OTHER_EDIT,
} from "./save-sentences";

const p = (key: string, text: string): JSONContent => ({
  type: "paragraph",
  attrs: { key },
  content: [{ type: "text", text }],
});

let editor: Editor | undefined;
let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  editor?.destroy();
  editor = undefined;
});

/** A fake toast manager: the toasts shown, in the order added (the last in front). */
function fakeToasts() {
  const shown: PairToastOptions[] = [];
  const closed: string[] = [];
  return {
    shown,
    closed,
    open: () => shown.filter((options) => !closed.includes(options.id)),
    manager: {
      add: (options: PairToastOptions) => {
        shown.push(options);
        return options.id;
      },
      close: (id: string) => {
        closed.push(id);
      },
    },
  };
}

function page(at: string) {
  editor = new Editor({
    extensions: pageExtensions(),
    content: {
      type: "doc",
      content: [
        p("b0", "One theirs."),
        p("b1", "One mine."),
        p("b2", "Between."),
        p("b3", "Two theirs."),
        p("b4", "Two mine."),
      ],
    },
  });
  editor.registerPlugin(keptPairs());
  const { view } = editor;
  let end = 0;
  view.state.doc.descendants((node, position) => {
    if (node.isTextblock && node.textContent === at) end = position + 1 + node.content.size;
    return true;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
  const toasts = fakeToasts();
  stop = watchPairToasts(editor, toasts.manager);
  return { view, toasts, editor };
}

function mark(view: Editor["view"], ...pairs: { theirs: string[]; mine: string[] }[]) {
  const { tr } = view.state;
  const places = pairs.map(({ theirs, mine }) => ({
    theirs: blocksWithKeys(tr.doc, new Set(theirs)),
    mine: blocksWithKeys(tr.doc, new Set(mine)),
  }));
  view.dispatch(markPairs(tr, places).setMeta(FROM_CORE, true).setMeta("addToHistory", false));
}

const both = [
  { theirs: ["b0"], mine: ["b1"] },
  { theirs: ["b3"], mine: ["b4"] },
];

/** A toast's button by its label. */
const button = (options: PairToastOptions, label: string) => {
  const found = options.data.choices.find((choice) => choice.label === label);
  if (!found) throw new Error(`No "${label}" button`);
  return found;
};

describe("a kept pair's toast", () => {
  it("shows the approved words and two buttons, and stays until it's answered or closed", () => {
    const { view, toasts } = page("One mine.");
    mark(view, both[0]!);
    expect(toasts.open()).toHaveLength(1);
    const [shown] = toasts.open();
    expect(shown).toMatchObject({
      title: BOTH_VERSIONS_SAVED,
      description: EDITED_ELSEWHERE,
      type: "choice",
      timeout: 0,
    });
    expect(shown!.data.choices.map((choice) => choice.label)).toEqual([
      KEEP_MY_EDIT,
      KEEP_OTHER_EDIT,
    ]);
  });

  it("'Keep my edit' removes theirs and closes the toast", () => {
    const { view, toasts } = page("One mine.");
    mark(view, both[0]!);
    button(toasts.open()[0]!, KEEP_MY_EDIT).onClick();
    expect(view.state.doc.textContent).toBe("One mine.Between.Two theirs.Two mine.");
    expect(toasts.open()).toEqual([]);
  });

  it("'Keep other edit' removes mine and closes the toast", () => {
    const { view, toasts } = page("Between.");
    mark(view, both[0]!);
    button(toasts.open()[0]!, KEEP_OTHER_EDIT).onClick();
    expect(view.state.doc.textContent).toBe("One theirs.Between.Two theirs.Two mine.");
    expect(toasts.open()).toEqual([]);
  });

  it("closed, drops the pair's marks and leaves both blocks", () => {
    const { view, toasts } = page("Between.");
    mark(view, both[0]!);
    toasts.open()[0]!.onClose();
    expect(pairsOf(view.state)).toEqual([]);
    expect(view.state.doc.textContent).toBe("One theirs.One mine.Between.Two theirs.Two mine.");
  });

  it("goes when one of its blocks is edited", () => {
    const { view, toasts } = page("One mine.");
    mark(view, both[0]!);
    view.dispatch(view.state.tr.insertText("!"));
    expect(toasts.open()).toEqual([]);
  });

  it("goes when the Page is left, with the marks", () => {
    const { view, toasts } = page("One mine.");
    mark(view, both[0]!);
    stop?.();
    stop = undefined;
    expect(toasts.open()).toEqual([]);
  });
});

describe("two pairs' toasts", () => {
  it("are one each, the pair with the cursor in front, and each acts on its own pair", () => {
    const { view, toasts } = page("Two mine.");
    mark(view, ...both);
    expect(toasts.open()).toHaveLength(2);
    // The last added is in front.
    const [behind, front] = toasts.open();
    button(front!, KEEP_MY_EDIT).onClick();
    expect(view.state.doc.textContent).toBe("One theirs.One mine.Between.Two mine.");
    button(behind!, KEEP_OTHER_EDIT).onClick();
    expect(view.state.doc.textContent).toBe("One theirs.Between.Two mine.");
    expect(toasts.open()).toEqual([]);
  });

  it("move the border to the pair a toast is pointed at, and back when it's left", () => {
    const { view, toasts } = page("Between.");
    mark(view, ...both);
    const [behind] = toasts.open();
    const asked = () => keptPairsKey.getState(view.state)?.asked;
    const [first, second] = pairsOf(view.state);
    expect(asked()).toBe(first!.id);
    behind!.data.onPoint(true);
    expect(asked()).toBe(second!.id);
    behind!.data.onPoint(false);
    expect(asked()).toBe(first!.id);
  });
});

describe("a kept pair of table rows' toast", () => {
  it("says the row was edited at the same time, with the same two buttons", () => {
    const row = (...texts: string[]): JSONContent => ({
      type: "tableRow",
      content: texts.map((text) => ({
        type: "tableCell",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      })),
    });
    editor = new Editor({
      extensions: pageExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "table",
            attrs: { key: "b0" },
            content: [row("Item"), row("Dinner at nine"), row("Dinner at eight")],
          },
        ],
      },
    });
    editor.registerPlugin(keptPairs());
    const toasts = fakeToasts();
    stop = watchPairToasts(editor, toasts.manager);
    const { view } = editor;
    const { pairs } = rowsReported(view.state.doc, [
      { table: "b0", rows: [{ kind: "kept-both", theirs: 1, mine: 2 }] },
    ]);
    view.dispatch(markPairs(view.state.tr, pairs).setMeta(FROM_CORE, true));
    const [shown] = toasts.open();
    expect(shown).toMatchObject({
      title: BOTH_VERSIONS_SAVED,
      description: "Another device, an agent or someone else edited this row at the same time.",
    });
    button(shown!, KEEP_OTHER_EDIT).onClick();
    expect(view.state.doc.textContent).toBe("ItemDinner at nine");
  });
});
