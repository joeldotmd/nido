import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  askPair,
  dropPair,
  keepEdit,
  keptPairs,
  keptPairsKey,
  markPairs,
  pairsOf,
} from "./kept-pairs";
import { pageExtensions } from "./page-schema";
import { FROM_CORE } from "./page-typing";
import { blocksWithKeys, rowsReported } from "./outside-changes";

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

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/** Each pair the plugin brought into view, as the text of its blocks. */
let broughtIntoView: string[][] = [];
/** The places of the pair brought into view last, as they are now. */
let placesNow: () => number[] = () => [];

/** A Page of `blocks` with the pairs' plugin, the cursor at the end of the block reading `at`. */
function showing(at: string, ...blocks: JSONContent[]) {
  editor = new Editor({
    extensions: pageExtensions(),
    content: { type: "doc", content: blocks },
  });
  broughtIntoView = [];
  editor.registerPlugin(
    keptPairs({
      bringIntoView: (view, places) => {
        placesNow = places;
        broughtIntoView.push(places().map((at) => view.state.doc.nodeAt(at)?.textContent ?? ""));
      },
    }),
  );
  const { view } = editor;
  moveTo(view, at);
  return view;
}

type View = ReturnType<typeof showing>;

function moveTo(view: View, at: string) {
  let end = 0;
  view.state.doc.descendants((node, position) => {
    if (node.isTextblock && node.textContent === at) end = position + 1 + node.content.size;
    return true;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
}

/** Marks the pairs Core reported, by key, as the Page does after taking Core's document. */
function mark(view: View, ...pairs: { theirs: string[]; mine: string[] }[]) {
  const { tr } = view.state;
  const places = pairs.map(({ theirs, mine }) => ({
    theirs: blocksWithKeys(tr.doc, new Set(theirs)),
    mine: blocksWithKeys(tr.doc, new Set(mine)),
  }));
  view.dispatch(markPairs(tr, places).setMeta(FROM_CORE, true).setMeta("addToHistory", false));
}

/** Each pair, front first, as the text of its blocks. */
const shown = (view: View) =>
  pairsOf(view.state).map(({ theirs, mine }) => ({
    theirs: theirs.map((at) => view.state.doc.nodeAt(at)?.textContent),
    mine: mine.map((at) => view.state.doc.nodeAt(at)?.textContent),
  }));

/** The classes the marks give each block in the editor's page, by its text. */
const classes = (view: View) => {
  const found: Record<string, string> = {};
  view.dom.querySelectorAll(".nido-kept").forEach((element) => {
    found[element.textContent ?? ""] = element.className;
  });
  return found;
};

describe("a kept pair", () => {
  it("is marked from Core's report: theirs as the other edit, mine as my edit", () => {
    const view = showing("Mine.", p("b0", "Theirs."), p("b1", "Mine."), p("b2", "After."));
    mark(view, { theirs: ["b0"], mine: ["b1"] });
    expect(shown(view)).toEqual([{ theirs: ["Theirs."], mine: ["Mine."] }]);
    expect(classes(view)).toEqual({
      "Theirs.": "nido-kept nido-kept-theirs",
      "Mine.": "nido-kept nido-kept-mine",
    });
  });

  it("in a list marks its items", () => {
    const list = {
      type: "bulletList",
      attrs: { key: "b0" },
      content: [item("b0.0", "theirs"), item("b0.1", "mine")],
    };
    const view = showing("mine", list);
    mark(view, { theirs: ["b0.0"], mine: ["b0.1"] });
    expect(shown(view)).toEqual([{ theirs: ["theirs"], mine: ["mine"] }]);
  });

  it("'Keep my edit' removes theirs as an edit of mine, and the marks go", () => {
    const view = showing("Mine.", p("b0", "Theirs."), p("b1", "Mine."), p("b2", "After."));
    mark(view, { theirs: ["b0"], mine: ["b1"] });
    const [pair] = pairsOf(view.state);
    const keep = keepEdit(view.state, pair!.id, "mine");
    expect(keep?.getMeta(FROM_CORE)).toBeUndefined();
    view.dispatch(keep!);
    expect(view.state.doc.textContent).toBe("Mine.After.");
    expect(shown(view)).toEqual([]);
  });

  it("'Keep other edit' removes mine, and the marks go", () => {
    const view = showing("After.", p("b0", "Theirs."), p("b1", "Mine."), p("b2", "After."));
    mark(view, { theirs: ["b0"], mine: ["b1"] });
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "theirs")!);
    expect(view.state.doc.textContent).toBe("Theirs.After.");
    expect(shown(view)).toEqual([]);
  });

  it.each(["Theirs.", "Mine."])("goes when %s is edited", (edited) => {
    const view = showing("After.", p("b0", "Theirs."), p("b1", "Mine."), p("b2", "After."));
    mark(view, { theirs: ["b0"], mine: ["b1"] });
    moveTo(view, edited);
    view.dispatch(view.state.tr.insertText("!"));
    expect(shown(view)).toEqual([]);
  });

  it("stays when another block is edited, or a save's answer counts the keys again", () => {
    const view = showing("After.", p("b0", "Theirs."), p("b1", "Mine."), p("b2", "After."));
    mark(view, { theirs: ["b0"], mine: ["b1"] });
    view.dispatch(view.state.tr.insertText(" More."));
    const relabel = view.state.tr.setNodeAttribute(0, "key", "2~b0");
    view.dispatch(relabel.setMeta(FROM_CORE, true).setMeta("addToHistory", false));
    expect(shown(view)).toEqual([{ theirs: ["Theirs."], mine: ["Mine."] }]);
  });

  it("goes when it's dropped, as closing its toast does", () => {
    const view = showing("After.", p("b0", "Theirs."), p("b1", "Mine."), p("b2", "After."));
    mark(view, { theirs: ["b0"], mine: ["b1"] });
    view.dispatch(dropPair(view.state.tr, pairsOf(view.state)[0]!.id));
    expect(shown(view)).toEqual([]);
    expect(view.state.doc.textContent).toBe("Theirs.Mine.After.");
  });
});

describe("two pairs", () => {
  const blocks = () => [
    p("b0", "One theirs."),
    p("b1", "One mine."),
    p("b2", "Between."),
    p("b3", "Two theirs."),
    p("b4", "Two mine."),
  ];
  const both = [
    { theirs: ["b0"], mine: ["b1"] },
    { theirs: ["b3"], mine: ["b4"] },
  ];

  it("come with the pair that has the cursor first, then from the top down", () => {
    const view = showing("Two mine.", ...blocks());
    mark(view, ...both);
    expect(shown(view).map(({ mine }) => mine[0])).toEqual(["Two mine.", "One mine."]);
  });

  it("come from the top down when neither has the cursor", () => {
    const view = showing("Between.", ...blocks());
    mark(view, ...both);
    expect(shown(view).map(({ mine }) => mine[0])).toEqual(["One mine.", "Two mine."]);
  });

  it("mark the front pair, and the mark passes on when it's answered", () => {
    const view = showing("Between.", ...blocks());
    mark(view, ...both);
    expect(classes(view)["One mine."]).toContain("nido-kept-asked");
    expect(classes(view)["One theirs."]).toContain("nido-kept-asked");
    expect(classes(view)["Two mine."]).not.toContain("nido-kept-asked");
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "mine")!);
    // One pair left: nothing to tell apart, so no extra mark.
    expect(classes(view)["Two mine."]).toBe("nido-kept nido-kept-mine");
  });

  it("move the mark to the pair a toast points to, and back", () => {
    const view = showing("Between.", ...blocks());
    mark(view, ...both);
    const [, second] = pairsOf(view.state);
    view.dispatch(askPair(view.state.tr, second!.id));
    expect(classes(view)["Two mine."]).toContain("nido-kept-asked");
    expect(classes(view)["One mine."]).not.toContain("nido-kept-asked");
    view.dispatch(askPair(view.state.tr, null));
    expect(classes(view)["One mine."]).toContain("nido-kept-asked");
  });
});

describe("a pair that arrives while another shows", () => {
  it("comes in front, takes the border, and is brought into view", () => {
    const view = showing(
      "Between.",
      p("b0", "One theirs."),
      p("b1", "One mine."),
      p("b2", "Between."),
      p("b3", "Two theirs."),
      p("b4", "Two mine."),
    );
    mark(view, { theirs: ["b0"], mine: ["b1"] });
    expect(broughtIntoView).toEqual([["One theirs.", "One mine."]]);
    mark(view, { theirs: ["b3"], mine: ["b4"] });
    expect(shown(view).map(({ mine }) => mine[0])).toEqual(["Two mine.", "One mine."]);
    expect(classes(view)["Two mine."]).toContain("nido-kept-asked");
    expect(classes(view)["One mine."]).not.toContain("nido-kept-asked");
    expect(broughtIntoView.at(-1)).toEqual(["Two theirs.", "Two mine."]);
    // Answered, the one behind comes forward and is brought into view again.
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "mine")!);
    expect(broughtIntoView.at(-1)).toEqual(["One theirs.", "One mine."]);
  });
});

describe("a pair of list items with items under them", () => {
  const nested = (key: string, text: string, ...under: JSONContent[]): JSONContent => ({
    type: "listItem",
    attrs: { key },
    content: [
      { type: "paragraph", content: [{ type: "text", text }] },
      ...(under.length > 0 ? [{ type: "bulletList", content: under }] : []),
    ],
  });
  const page = () =>
    showing("Last.", {
      type: "bulletList",
      attrs: { key: "b0" },
      content: [
        nested("b0.0", "Parent theirs.", item("x0", "Child one."), item("x1", "Child two.")),
        nested("b0.1", "Parent mine."),
        nested("b0.2", "Last."),
      ],
    });
  /** Every line of the Page, in order. */
  const outline = (view: View) => {
    const lines: string[] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === "paragraph") lines.push(node.textContent);
      return true;
    });
    return lines;
  };

  it("'Keep my edit' keeps the items under theirs, under mine", () => {
    const view = page();
    mark(view, { theirs: ["b0.0"], mine: ["b0.1"] });
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "mine")!);
    expect(outline(view)).toEqual(["Parent mine.", "Child one.", "Child two.", "Last."]);
    const [mine] = view.state.doc.firstChild!.content.content;
    expect(mine!.childCount).toBe(2);
    expect(mine!.lastChild!.textContent).toBe("Child one.Child two.");
  });

  it("'Keep my edit' moves only the items under theirs that mine doesn't have", () => {
    const view = showing("Last.", {
      type: "bulletList",
      attrs: { key: "b0" },
      content: [
        nested("b0.0", "Parent theirs.", item("x0", "Child one."), item("x1", "Child two.")),
        nested("b0.1", "Parent mine.", item("y0", "Child one.")),
        nested("b0.2", "Last."),
      ],
    });
    mark(view, { theirs: ["b0.0"], mine: ["b0.1"] });
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "mine")!);
    expect(outline(view)).toEqual(["Parent mine.", "Child one.", "Child two.", "Last."]);
    expect(view.state.doc.firstChild!.firstChild!.childCount).toBe(2);
  });

  it("'Keep other edit' keeps theirs with its items", () => {
    const view = page();
    mark(view, { theirs: ["b0.0"], mine: ["b0.1"] });
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "theirs")!);
    expect(outline(view)).toEqual(["Parent theirs.", "Child one.", "Child two.", "Last."]);
  });
});

describe("the pair brought into view", () => {
  it("is found where it is now, after typing above it", () => {
    const view = showing("Above.", p("b0", "Above."), p("b1", "Theirs."), p("b2", "Mine."));
    mark(view, { theirs: ["b1"], mine: ["b2"] });
    view.dispatch(view.state.tr.insertText(" More words above."));
    expect(placesNow().map((at) => view.state.doc.nodeAt(at)?.textContent)).toEqual([
      "Theirs.",
      "Mine.",
    ]);
  });
});

describe("keeping a list item whose items differ further down", () => {
  const nested = (key: string, text: string, ...under: JSONContent[]): JSONContent => ({
    type: "listItem",
    attrs: { key },
    content: [
      { type: "paragraph", content: [{ type: "text", text }] },
      ...(under.length > 0 ? [{ type: "bulletList", content: under }] : []),
    ],
  });
  /** Every line of the Page, indented by its depth in lists. */
  const outline = (view: View) => {
    const lines: string[] = [];
    view.state.doc.descendants((node, position) => {
      if (node.type.name !== "paragraph") return true;
      const depth = view.state.doc.resolve(position).depth;
      lines.push(`${" ".repeat(depth)}${node.textContent}`);
      return false;
    });
    return lines;
  };
  const keepMine = (theirs: JSONContent, mine: JSONContent) => {
    const view = showing("Last.", {
      type: "bulletList",
      attrs: { key: "b0" },
      content: [theirs, mine, nested("b0.2", "Last.")],
    });
    mark(view, { theirs: ["b0.0"], mine: ["b0.1"] });
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "mine")!);
    return outline(view);
  };

  it("merges an item both have, adding what's under theirs, once", () => {
    const lines = keepMine(
      nested("b0.0", "Parent theirs.", nested("x0", "Child one.", item("x1", "Grandchild."))),
      nested("b0.1", "Parent mine.", nested("y0", "Child one.")),
    );
    expect(lines.map((line) => line.trim())).toEqual([
      "Parent mine.",
      "Child one.",
      "Grandchild.",
      "Last.",
    ]);
    expect(lines[2]!.length - lines[2]!.trim().length).toBeGreaterThan(
      lines[1]!.length - lines[1]!.trim().length,
    );
  });

  it("keeps an item theirs has twice and mine once, twice", () => {
    const lines = keepMine(
      nested("b0.0", "Parent theirs.", item("x0", "Same."), item("x1", "Same.")),
      nested("b0.1", "Parent mine.", item("y0", "Same.")),
    );
    expect(lines.map((line) => line.trim())).toEqual(["Parent mine.", "Same.", "Same.", "Last."]);
  });

  it("keeps mine's own extra item under an item both have", () => {
    const lines = keepMine(
      nested("b0.0", "Parent theirs.", nested("x0", "Child one.")),
      nested("b0.1", "Parent mine.", nested("y0", "Child one.", item("y1", "Mine under."))),
    );
    expect(lines.map((line) => line.trim())).toEqual([
      "Parent mine.",
      "Child one.",
      "Mine under.",
      "Last.",
    ]);
  });
});

describe("keeping a list item with no list under it", () => {
  it.each([
    ["bulletList", "listItem"],
    ["taskList", "taskItem"],
  ])("gives it a new %s of the other's items, fitting the schema", (list, kind) => {
    const entry = (key: string, text: string, under: JSONContent[] = []): JSONContent => ({
      type: kind,
      attrs: kind === "taskItem" ? { key, checked: false } : { key },
      content: [
        { type: "paragraph", content: [{ type: "text", text }] },
        ...(under.length > 0 ? [{ type: list, content: under }] : []),
      ],
    });
    const view = showing("Last.", {
      type: list,
      attrs: { key: "b0" },
      content: [
        entry("b0.0", "Parent theirs.", [entry("x0", "Child one."), entry("x1", "Child two.")]),
        entry("b0.1", "Parent mine."),
        entry("b0.2", "Last."),
      ],
    });
    mark(view, { theirs: ["b0.0"], mine: ["b0.1"] });
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "mine")!);
    const kept = view.state.doc.firstChild!.firstChild!;
    expect(kept.firstChild!.textContent).toBe("Parent mine.");
    expect(kept.lastChild!.type.name).toBe(list);
    expect(kept.lastChild!.textContent).toBe("Child one.Child two.");
    expect(() => view.state.doc.check()).not.toThrow();
  });
});

describe("a kept pair of table rows", () => {
  const cell = (type: string, text: string): JSONContent => ({
    type,
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  const row = (type: string, ...texts: string[]): JSONContent => ({
    type: "tableRow",
    content: texts.map((text) => cell(type, text)),
  });
  const table: JSONContent = {
    type: "table",
    attrs: { key: "b1" },
    content: [
      row("tableHeader", "Item", "Cost"),
      row("tableCell", "Dinner", "€60"),
      row("tableCell", "Dinner", "€45"),
      row("tableCell", "Tram", "€24"),
    ],
  };

  /** A Page with the table, its rows 1 and 2 marked as theirs and mine, as Core reports them. */
  function rowPair() {
    const view = showing("€24", p("b0", "Costs:"), table);
    const { pairs } = rowsReported(view.state.doc, [
      { table: "b1", rows: [{ kind: "kept-both", theirs: 1, mine: 2 }] },
    ]);
    view.dispatch(markPairs(view.state.tr, pairs).setMeta(FROM_CORE, true));
    return view;
  }
  const rows = (view: View) => {
    const found: string[] = [];
    view.state.doc.child(1).forEach((tableRow) => found.push(tableRow.textContent));
    return found;
  };

  it("marks each row, theirs as the other edit and mine as my edit", () => {
    const view = rowPair();
    expect(shown(view)).toEqual([{ theirs: ["Dinner€60"], mine: ["Dinner€45"] }]);
    expect(classes(view)).toEqual({
      "Dinner€60": "nido-kept nido-kept-theirs",
      "Dinner€45": "nido-kept nido-kept-mine",
    });
    expect(view.dom.querySelector("tr.nido-kept-mine")).not.toBeNull();
  });

  it("'Keep my edit' removes their row, and the marks go", () => {
    const view = rowPair();
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "mine")!);
    expect(rows(view)).toEqual(["ItemCost", "Dinner€45", "Tram€24"]);
    expect(shown(view)).toEqual([]);
  });

  it("'Keep other edit' removes my row, and the marks go", () => {
    const view = rowPair();
    view.dispatch(keepEdit(view.state, pairsOf(view.state)[0]!.id, "theirs")!);
    expect(rows(view)).toEqual(["ItemCost", "Dinner€60", "Tram€24"]);
    expect(shown(view)).toEqual([]);
  });

  it("goes when a cell of either row is edited", () => {
    const view = rowPair();
    moveTo(view, "€45");
    view.dispatch(view.state.tr.insertText("!"));
    expect(shown(view)).toEqual([]);
  });
});
