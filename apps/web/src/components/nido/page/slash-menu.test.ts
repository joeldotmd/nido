import { textWithEdits } from "@nido/core/page-text";
import { closeHistory, undo } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { blocksAt, blocksAtCursor } from "./block-actions";
import { pageEditsSince } from "./page-edits";
import { pageExtensions } from "./page-schema";
import { PageKeys } from "./page-keys";
import { FROM_CORE, PageTyping } from "./page-typing";
import { HEADING_ROWS, SLASH_ROWS, slashMatches, type SlashBlockRow } from "./slash-menu-items";
import {
  addBlockBeside,
  addRowBelow,
  blocksToAddBelow,
  closesUntypedMenu,
  inCallout,
  pickSlashRow,
  SlashMenu,
  slashMenuOf,
} from "./slash-menu";

const text = (value: string): JSONContent => ({ type: "text", text: value });
const paragraph = (words = "", attrs: Record<string, unknown> = {}): JSONContent => ({
  type: "paragraph",
  attrs,
  content: words === "" ? [] : [text(words)],
});

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/** A Page open for typing, with the cursor at the end of its block `at` (counted from 0). */
function editing(blocks: JSONContent[], at = 0) {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [...pageExtensions(), PageTyping, PageKeys, SlashMenu],
    content: { type: "doc", content: blocks },
    enableInputRules: false,
    enablePasteRules: false,
  });
  const shown = editor;
  let end = 0;
  shown.state.doc.forEach((node, offset, index) => {
    if (index === at) end = offset + node.nodeSize - 1;
  });
  shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, end)));
  return shown;
}

const fromCore = (transaction: Transaction) => transaction.setMeta(FROM_CORE, true);
const type = (shown: Editor, letters: string) => shown.commands.insertContent(letters);
const press = (shown: Editor, key: string) =>
  shown.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const tinted = (shown: Editor) =>
  [...shown.view.dom.querySelectorAll(".nido-slash-typed")].map((node) => node.textContent);
const row = (name: string): SlashBlockRow => {
  const found = [...SLASH_ROWS.flat(), ...HEADING_ROWS].find((each) => each.name === name);
  if (!found || !("command" in found)) throw new Error(`No row "${name}"`);
  return found;
};

describe('the "/" menu in a Page', () => {
  it('opens on "/" in an empty block, and what follows filters it', () => {
    const shown = editing([paragraph("Saturday is for the old town."), paragraph()], 1);
    type(shown, "/");
    expect(slashMenuOf(shown).state?.query).toBe("");
    type(shown, "hea");
    expect(slashMenuOf(shown).state?.query).toBe("hea");
    type(shown, "ding 5");
    expect(slashMenuOf(shown).state?.query).toBe("heading 5");
  });

  it("types a slash, and opens nothing, in the middle of text or in code", () => {
    const shown = editing([paragraph("Saturday")]);
    type(shown, "/");
    expect(slashMenuOf(shown).state).toBeNull();
    expect(shown.state.doc.textContent).toBe("Saturday/");

    const code = editing([{ type: "nidoCode", content: [] }]);
    type(code, "/");
    expect(slashMenuOf(code).state).toBeNull();
  });

  it("types a slash, and opens nothing, in an empty table cell: a cell holds one line", () => {
    const cell = (type: string, words = "") => ({ type, content: [paragraph(words)] });
    const table: JSONContent = {
      type: "table",
      attrs: { editable: true },
      content: [
        { type: "tableRow", content: [cell("tableHeader", "Item")] },
        { type: "tableRow", content: [cell("tableCell")] },
      ],
    };
    const shown = editing([table]);
    let empty = 0;
    shown.state.doc.descendants((node, position) => {
      if (node.type.name === "tableCell") empty = position + 2;
    });
    shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, empty)));
    type(shown, "/");
    expect(slashMenuOf(shown).state).toBeNull();
    expect(shown.state.doc.textContent).toBe("Item/");
  });

  it("types a slash, and opens nothing, in an empty callout title: a title holds one line", () => {
    const callout: JSONContent = {
      type: "callout",
      attrs: { kind: "note" },
      content: [{ type: "calloutTitle" }, paragraph("Body.")],
    };
    const shown = editing([callout]);
    shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, 2)));
    type(shown, "/");
    expect(slashMenuOf(shown).state).toBeNull();
    expect(shown.state.doc.child(0).child(0).textContent).toBe("/");
  });

  it("closes on a space right after the slash", () => {
    const shown = editing([paragraph()]);
    type(shown, "/");
    type(shown, " ");
    expect(slashMenuOf(shown).state).toBeNull();
  });

  it('tints the "/" and the letters after it while the menu is open, and not after Escape', () => {
    const shown = editing([paragraph()]);
    type(shown, "/he");
    expect(tinted(shown)).toEqual(["/he"]);
    press(shown, "Escape");
    expect(slashMenuOf(shown).state).toBeNull();
    expect(tinted(shown)).toEqual([]);
    // Typing on after Escape keeps the letters plain.
    type(shown, "a");
    expect(slashMenuOf(shown).state).toBeNull();
    expect(shown.state.doc.textContent).toBe("/hea");
  });

  it.each([
    ["Text", "paragraph"],
    ["Heading 1", "heading:1"],
    ["Heading 4", "heading:4"],
    ["Heading 6", "heading:6"],
    ["Bulleted list", "bulletList"],
    ["Numbered list", "orderedList"],
    ["To-do", "bulletList"],
    ["Quote", "blockquote"],
    ["Code block", "nidoCode"],
  ])("%s makes its block in place of the typed letters, keeping the block's key", (name, made) => {
    const shown = editing(
      [paragraph("Above."), paragraph("", { key: "b1", blockId: "plan" }), paragraph("Below.")],
      1,
    );
    type(shown, "/x");
    const { state } = slashMenuOf(shown);
    if (!state) throw new Error("The menu isn't open");
    expect(pickSlashRow(shown, state.range, row(name))).toBe(true);
    const block = shown.state.doc.child(1);
    const [kind, level] = made.split(":");
    expect(block.type.name).toBe(kind);
    if (level) expect(block.attrs.level).toBe(Number(level));
    expect(block.textContent).toBe("");
    let keyed: Record<string, unknown> = {};
    block.descendants((node) => {
      if (node.attrs.key === "b1") keyed = node.attrs;
    });
    if (block.attrs.key === "b1") keyed = block.attrs;
    expect(keyed).toMatchObject({ key: "b1", blockId: "plan" });
    expect(shown.state.doc.child(0).textContent).toBe("Above.");
    expect(shown.state.doc.child(2).textContent).toBe("Below.");
    expect(slashMenuOf(shown).state).toBeNull();
  });

  it.each([
    ["Bulleted list", "bulletList", null],
    ["Numbered list", "orderedList", null],
    ["To-do", "bulletList", false],
    ["Quote", "blockquote", null],
  ])(
    "%s picked in an empty block of its own kind leaves that block as it is",
    (name, kind, checked) => {
      const inner = paragraph("", { key: "b1", blockId: "plan" });
      const item: JSONContent = { type: "listItem", attrs: { checked }, content: [inner] };
      const block: JSONContent = { type: kind, content: [kind === "blockquote" ? inner : item] };
      const shown = editing([paragraph("Above."), block, paragraph("Below.")], 1);
      type(shown, "/");
      const { state } = slashMenuOf(shown);
      if (!state) throw new Error("The menu isn't open");
      expect(pickSlashRow(shown, state.range, row(name))).toBe(true);
      expect(shown.state.doc.childCount).toBe(3);
      expect(shown.state.doc.child(1).type.name).toBe(kind);
      expect(shown.state.doc.child(1).textContent).toBe("");
      if (kind !== "blockquote") {
        expect(shown.state.doc.child(1).firstChild?.attrs.checked).toBe(checked);
      }
      expect(slashMenuOf(shown).state).toBeNull();
    },
  );

  it("a list picked in a nested list of another kind changes that list, not the one around it", () => {
    const item = (content: JSONContent[]): JSONContent => ({ type: "listItem", content });
    const shown = editing([
      {
        type: "orderedList",
        content: [
          item([
            paragraph("Pack"),
            {
              type: "bulletList",
              content: [item([paragraph("", { key: "b1", blockId: "plan" })])],
            },
          ]),
        ],
      },
    ]);
    // The cursor in the nested list's empty item.
    let inside = 0;
    shown.state.doc.descendants((node, pos) => {
      if (node.attrs.key === "b1") inside = pos + 1;
    });
    shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, inside)));
    type(shown, "/");
    const { state } = slashMenuOf(shown);
    if (!state) throw new Error("The menu isn't open");
    expect(pickSlashRow(shown, state.range, row("Numbered list"))).toBe(true);
    const outer = shown.state.doc.child(0);
    expect(outer.type.name).toBe("orderedList");
    expect(outer.child(0).child(1).type.name).toBe("orderedList");
  });

  it("Divider puts a divider in place of the typed letters, and the cursor in a block after it", () => {
    const shown = editing([paragraph("Above."), paragraph(), paragraph("Below.")], 1);
    type(shown, "/div");
    const { state } = slashMenuOf(shown);
    if (!state) throw new Error("The menu isn't open");
    expect(pickSlashRow(shown, state.range, row("Divider"))).toBe(true);
    expect(shown.state.doc.child(1).type.name).toBe("horizontalRule");
    expect(shown.state.doc.textContent).toBe("Above.Below.");
    expect(shown.state.selection.$from.parent.type.isTextblock).toBe(true);
  });

  it("Table puts a new table in place of the typed letters: 3 columns, a header row and 2 rows, the cursor in its first cell", () => {
    const shown = editing([paragraph("Above."), paragraph(), paragraph("Below.")], 1);
    type(shown, "/table");
    const { state } = slashMenuOf(shown);
    if (!state) throw new Error("The menu isn't open");
    expect(pickSlashRow(shown, state.range, row("Table"))).toBe(true);
    const table = shown.state.doc.child(1);
    expect(table.type.name).toBe("table");
    expect(table.childCount).toBe(3);
    table.forEach((tableRow, _offset, index) => {
      expect(tableRow.childCount).toBe(3);
      tableRow.forEach((cell) => {
        expect(cell.type.name).toBe(index === 0 ? "tableHeader" : "tableCell");
        expect(cell.textContent).toBe("");
      });
    });
    expect(shown.state.doc.textContent).toBe("Above.Below.");
    const { $from } = shown.state.selection;
    expect($from.node(-1).type.name).toBe("tableHeader");
    expect($from.index(-2)).toBe(0);
    expect($from.index(-3)).toBe(0);
  });
  it("Callout puts a note in place of the typed letters, its title empty, the cursor in its body's empty line", () => {
    const shown = editing([paragraph("Above."), paragraph(), paragraph("Below.")], 1);
    type(shown, "/callout");
    const { state } = slashMenuOf(shown);
    if (!state) throw new Error("The menu isn't open");
    expect(pickSlashRow(shown, state.range, row("Callout"))).toBe(true);
    const callout = shown.state.doc.child(1);
    expect(callout.type.name).toBe("callout");
    expect(callout.attrs.kind).toBe("note");
    expect(
      callout.content.content.map((child) => `${child.type.name}:${child.textContent}`),
    ).toEqual(["calloutTitle:", "paragraph:"]);
    expect(shown.state.doc.textContent).toBe("Above.Below.");
    const { $from } = shown.state.selection;
    expect([$from.parent.type.name, $from.node(-1).type.name]).toEqual(["paragraph", "callout"]);
  });

  it('the Callout row "/warning" finds adds a warning', () => {
    const shown = editing([paragraph("Above."), paragraph()], 1);
    type(shown, "/warning");
    const { state } = slashMenuOf(shown);
    if (!state) throw new Error("The menu isn't open");
    const [found] = slashMatches(state.query);
    if (!found) throw new Error("No row");
    expect(pickSlashRow(shown, state.range, found)).toBe(true);
    expect(shown.state.doc.child(1).attrs.kind).toBe("warning");
    expect(shown.state.doc.textContent).toBe("Above.");
  });

  it("knows a callout's body from the rest of the Page, where Callout is offered", () => {
    const callout: JSONContent = {
      type: "callout",
      attrs: { kind: "note" },
      content: [{ type: "calloutTitle" }, paragraph("Body."), paragraph()],
    };
    const shown = editing([paragraph("Above."), callout, paragraph()], 2);
    expect(inCallout(shown.state, shown.state.selection.from)).toBe(false);
    shown.view.dispatch(
      shown.state.tr.setSelection(
        TextSelection.create(shown.state.doc, shown.state.doc.child(0).nodeSize + 4),
      ),
    );
    expect(shown.state.selection.$from.parent.textContent).toBe("Body.");
    expect(inCallout(shown.state, shown.state.selection.from)).toBe(true);
  });
});

describe('the "+" beside a block', () => {
  const shapes = (shown: Editor) =>
    shown.state.doc.children.map((node) => `${node.type.name}:${node.textContent}`);

  const words = (value: string) => paragraph(value);
  const item = (value: string, attrs = {}, ...inside: JSONContent[]): JSONContent => ({
    type: "listItem",
    attrs,
    content: [value ? words(value) : paragraph(), ...inside],
  });
  const list = (...content: JSONContent[]): JSONContent => ({ type: "bulletList", content });
  const callout: JSONContent = {
    type: "callout",
    attrs: { kind: "tip" },
    content: [{ type: "calloutTitle", content: [text("Title")] }, words("Body.")],
  };
  /** The page as nested names, with `|` for the cursor. */
  const outline = (shown: Editor) => {
    const at = shown.state.selection.$from.parent;
    const line = (node: Node): string => {
      const box = node.attrs.checked === false ? "[ ]" : node.attrs.checked === true ? "[x]" : "";
      const inside = node.isTextblock
        ? node.textContent + (node === at ? "|" : "")
        : node.children.map(line).join(", ");
      return node.type.name === "paragraph" ? inside : `${node.type.name}${box}(${inside})`;
    };
    return shown.state.doc.children.map(line);
  };
  /** Presses the "+" of the block the handle finds at the text `value`. */
  const add = (shown: Editor, value: string, above = false) => {
    let place = -1;
    shown.state.doc.descendants((node, position) => {
      if (node.isTextblock && node.textContent === value && place < 0) place = position;
    });
    addBlockBeside(shown, blocksAt(shown.state, place)!, above);
  };

  it.each<[string, JSONContent[], string, string[], string[]]>([
    ["text", [words("A"), words("B")], "A", ["A", "|", "B"], ["|", "A", "B"]],
    [
      "a bullet, with the items under it",
      [list(item("A", {}, list(item("A1"))), item("B"))],
      "A",
      ["bulletList(listItem(A, bulletList(listItem(A1))), listItem(|), listItem(B))"],
      ["bulletList(listItem(|), listItem(A, bulletList(listItem(A1))), listItem(B))"],
    ],
    [
      "a nested bullet",
      [list(item("A", {}, list(item("A1"))))],
      "A1",
      ["bulletList(listItem(A, bulletList(listItem(A1), listItem(|))))"],
      ["bulletList(listItem(A, bulletList(listItem(|), listItem(A1))))"],
    ],
    [
      "a ticked to-do",
      [list(item("A", { checked: true }))],
      "A",
      ["bulletList(listItem[x](A), listItem[ ](|))"],
      ["bulletList(listItem[ ](|), listItem[x](A))"],
    ],
    [
      "a line in a callout",
      [callout],
      "Body.",
      ["callout(calloutTitle(Title), Body., |)"],
      ["callout(calloutTitle(Title), |, Body.)"],
    ],
    [
      "a callout, at its title",
      [callout],
      "Title",
      ["callout(calloutTitle(Title), Body.)", "|"],
      ["|", "callout(calloutTitle(Title), Body.)"],
    ],
    [
      "a quote",
      [{ type: "blockquote", content: [words("A"), words("B")] }],
      "B",
      ["blockquote(A, B)", "|"],
      ["|", "blockquote(A, B)"],
    ],
    [
      "a code block, also an empty one",
      [{ type: "nidoCode" }],
      "",
      ["nidoCode()", "|"],
      ["|", "nidoCode()"],
    ],
  ])("adds an empty block below or above %s", (_name, blocks, at, below, above) => {
    for (const [isAbove, expected] of [
      [false, below],
      [true, above],
    ] as const) {
      const shown = editing(blocks);
      const before = shown.state.doc;
      add(shown, at, isAbove);
      expect(outline(shown)).toEqual(expected);
      expect(slashMenuOf(shown).state).toMatchObject({ query: "", typed: false });
      expect(slashMenuOf(shown).state?.range.from).toBe(shown.state.selection.from);
      expect(undo(shown.state, shown.view.dispatch)).toBe(true);
      expect(shown.state.doc.eq(before)).toBe(true);
    }
  });

  it("adds below and above a divider", () => {
    for (const [above, expected] of [
      [false, ["A", "horizontalRule()", "|"]],
      [true, ["A", "|", "horizontalRule()"]],
    ] as const) {
      const shown = editing([words("A"), { type: "horizontalRule" }]);
      addBlockBeside(shown, blocksAt(shown.state, 3)!, above);
      expect(outline(shown)).toEqual(expected);
    }
  });

  it.each<[string, JSONContent, string]>([
    ["line", paragraph(), "|"],
    ["heading", { type: "heading", attrs: { level: 2 } }, "heading(|)"],
    ["item", list(item("")), "bulletList(listItem(|))"],
    ["quote", { type: "blockquote", content: [paragraph()] }, "blockquote(|)"],
  ])("opens the menu on an empty %s itself, also with Alt", (_name, block, expected) => {
    for (const above of [false, true]) {
      const shown = editing([block, words("After.")]);
      add(shown, "", above);
      expect(outline(shown)).toEqual([expected, "After."]);
      expect(slashMenuOf(shown).state).not.toBeNull();
    }
  });

  it("makes a paragraph of a new last item when Text is picked, so a page goes on after a list", () => {
    const shown = editing([list(item("A"))]);
    add(shown, "A");
    pickSlashRow(shown, slashMenuOf(shown).state!.range, row("Text"));
    expect(outline(shown)).toEqual(["bulletList(listItem(A))", "|"]);
  });

  /** Puts the cursor at the end of the text `value`. */
  const cursorIn = (shown: Editor, value: string) => {
    let end = -1;
    shown.state.doc.descendants((node, position) => {
      if (node.isTextblock && node.textContent === value && end < 0) {
        end = position + node.nodeSize - 1;
      }
    });
    shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, end)));
  };

  const TABLE = `table(${["Header", "Cell", "Cell"]
    .map((cell, line) => {
      const one = `table${cell}()`;
      const first = line === 0 ? `table${cell}(|)` : one;
      return `tableRow(${[first, one, one].join(", ")})`;
    })
    .join(", ")})`;
  const ROWS: [string, string][] = [
    ["Text", "|"],
    ["Heading 1", "heading(|)"],
    ["Heading 6", "heading(|)"],
    ["Bulleted list", "bulletList(listItem(|))"],
    ["Numbered list", "orderedList(listItem(|))"],
    ["To-do", "bulletList(listItem[ ](|))"],
    ["Quote", "blockquote(|)"],
    ["Code block", "nidoCode(|)"],
    ["Table", TABLE],
    ["Callout", "callout(calloutTitle(), |)"],
  ];

  describe.each<[string, (callout: JSONContent) => JSONContent, string]>([
    ["a callout", (inside) => inside, "*"],
    [
      "a callout in a bullet",
      (inside) => list(item("A", {}, inside), item("B")),
      "bulletList(listItem(A, *), listItem(B))",
    ],
    [
      "a callout in a numbered to-do",
      (inside) => ({
        type: "orderedList",
        content: [item("A", { checked: false }, inside), item("B")],
      }),
      "orderedList(listItem[ ](A, *), listItem(B))",
    ],
    [
      "a callout in a quote",
      (inside) => ({ type: "blockquote", content: [inside, words("Q")] }),
      "blockquote(*, Q)",
    ],
    [
      "a callout in a quote in a bullet",
      (inside) => list(item("A", {}, { type: "blockquote", content: [inside] }), item("B")),
      "bulletList(listItem(A, blockquote(*)), listItem(B))",
    ],
  ])("picking a type in %s", (_name, around, outside) => {
    const TYPES = [...ROWS, ["Heading 2", "heading(|)"]].filter(([name]) => name !== "Callout");
    const heading: JSONContent = { type: "heading", attrs: { level: 2, key: "k", blockId: "one" } };
    const line = paragraph("", { key: "k", blockId: "one" });

    it.each<[string, JSONContent[], string]>([
      ["a new block", [], "Body."],
      ["an empty line", [line], ""],
      ["an empty heading", [heading], ""],
    ])("changes only %s", (_from, last, at) => {
      // Beside a quote, the "+" adds below the whole quote.
      if (outside.includes("blockquote")) return;
      for (const [name, made] of TYPES) {
        const shown = editing([around({ ...callout, content: [...callout.content!, ...last] })]);
        const expected = outside.replace("*", `callout(calloutTitle(Title), Body., ${made})`);
        const before = shown.state.doc;
        add(shown, at);
        // Someone takes longer to pick than undo's half second for joining edits.
        shown.view.dispatch(closeHistory(shown.state.tr));
        const added = shown.state.doc;
        expect(pickSlashRow(shown, slashMenuOf(shown).state!.range, row(name!))).toBe(true);
        expect([name, ...outline(shown)]).toEqual([name, expected]);
        if (!shown.state.doc.eq(added)) undo(shown.state, shown.view.dispatch);
        expect([name, shown.state.doc.eq(added)]).toEqual([name, true]);
        if (!added.eq(before)) undo(shown.state, shown.view.dispatch);
        expect(shown.state.doc.eq(before)).toBe(true);
      }
    });

    it('changes only the line with a typed "/", and keeps its ID', () => {
      for (const [name, made] of TYPES) {
        const shown = editing([around({ ...callout, content: [...callout.content!, line] })]);
        cursorIn(shown, "");
        type(shown, "/");
        pickSlashRow(shown, slashMenuOf(shown).state!.range, row(name!));
        const expected = outside.replace("*", `callout(calloutTitle(Title), Body., ${made})`);
        expect([name, ...outline(shown)]).toEqual([name, expected]);
        if (name === "Table") continue;
        const ids: unknown[] = [];
        shown.state.doc.descendants((node) => void ids.push(node.attrs.blockId));
        expect([name, ids.filter((id) => id === "one").length]).toEqual([name, 1]);
      }
    });
  });

  const quote = (...content: JSONContent[]): JSONContent => ({ type: "blockquote", content });

  describe.each<[string, JSONContent, string]>([
    ["the last bullet", list(item("1"), item("2")), "bulletList(listItem(1), listItem(2)), *"],
    [
      "a bullet between others",
      list(item("2"), item("3")),
      "bulletList(listItem(2), listItem(3)), *",
    ],
    [
      "a nested bullet",
      list(item("1", {}, list(item("2"), item("3"))), item("4")),
      "bulletList(listItem(1, bulletList(listItem(2), listItem(3))), listItem(4)), *",
    ],
    [
      "a number between others",
      { type: "orderedList", content: [item("2"), item("3")] },
      "orderedList(listItem(2), listItem(3)), *",
    ],
  ])("picking a type in %s", (_name, inner, body) => {
    const inCallout = (inside: JSONContent) => ({
      ...callout,
      content: [callout.content![0]!, inside],
    });
    const places: [(inside: JSONContent) => JSONContent, string][] = [
      [inCallout, "callout(calloutTitle(Title), *)"],
      [
        (inside) => list(item("A", {}, inCallout(inside)), item("B")),
        "bulletList(listItem(A, callout(calloutTitle(Title), *)), listItem(B))",
      ],
      [
        (inside) => quote(inCallout(inside), words("Q")),
        "blockquote(callout(calloutTitle(Title), *), Q)",
      ],
      [(inside) => quote(inside, words("Q")), "blockquote(*, Q)"],
      [(inside) => quote(inside), "blockquote(*)"],
      [
        (inside) => list(item("A", {}, quote(inside)), item("B")),
        "bulletList(listItem(A, blockquote(*)), listItem(B))",
      ],
    ];

    it.each([
      ["Text", "|"],
      ["Heading 2", "heading(|)"],
      ["Code block", "nidoCode(|)"],
      ["Quote", "blockquote(|)"],
    ])("adds %s below the whole list, inside its callout or quote", (name, block) => {
      for (const [around, outside] of places) {
        // In a quote, Quote adds a line of that quote.
        const made = name === "Quote" && outside.includes("blockquote(*") ? "|" : block;
        const shown = editing([around(inner), words("After.")]);
        cursorIn(shown, "2");
        press(shown, "Enter");
        shown.view.dispatch(closeHistory(shown.state.tr));
        const before = shown.state.doc;
        type(shown, "/");
        pickSlashRow(shown, slashMenuOf(shown).state!.range, row(name));
        expect(outline(shown)).toEqual([outside.replace("*", body.replace("*", made)), "After."]);
        undo(shown.state, shown.view.dispatch);
        expect(shown.state.doc.toJSON()).toEqual(before.toJSON());
      }
    });

    it.each([
      ["Text", "|"],
      ["Heading 2", "heading(|)"],
      ["Code block", "nidoCode(|)"],
      ["Quote", "blockquote(|)"],
    ])('adds %s below the whole list with the "+"', (name, made) => {
      for (const [around, outside] of places) {
        // In a quote, the "+" adds below the whole quote.
        if (outside.includes("blockquote")) continue;
        const shown = editing([around(inner), words("After.")]);
        cursorIn(shown, "2");
        press(shown, "Enter");
        const before = shown.state.doc;
        // The "+" beside an empty bullet uses that bullet.
        addBlockBeside(shown, blocksAtCursor(shown.state)!);
        expect(shown.state.doc.eq(before)).toBe(true);
        pickSlashRow(shown, slashMenuOf(shown).state!.range, row(name));
        expect(outline(shown)).toEqual([outside.replace("*", body.replace("*", made)), "After."]);
      }
    });
  });

  it.each([
    ["Text", "|"],
    ["Heading 2", "heading(|)"],
    ["Code block", "nidoCode(|)"],
    ["Quote", "blockquote(|)"],
  ])("moves %s from a bullet's second line below the whole list", (name, block) => {
    const inner = list(item("1", {}, paragraph()), item("2"));
    const body = "bulletList(listItem(1), listItem(2))";
    for (const inQuote of [true, false]) {
      const around = inQuote
        ? quote(inner)
        : { ...callout, content: [callout.content![0]!, inner] };
      const made = name === "Quote" && inQuote ? "|" : block;
      const shown = editing([around]);
      cursorIn(shown, "");
      const before = shown.state.doc;
      type(shown, "/");
      pickSlashRow(shown, slashMenuOf(shown).state!.range, row(name));
      expect(outline(shown)).toEqual([
        inQuote ? `blockquote(${body}, ${made})` : `callout(calloutTitle(Title), ${body}, ${made})`,
      ]);
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.toJSON()).toEqual(before.toJSON());
    }
  });

  it.each([
    ["Text", "|"],
    ["Heading 2", "heading(|)"],
    ["Code block", "nidoCode(|)"],
    ["Quote", "|"],
  ])("replaces a quote's only bullet with %s, and keeps its ID", (name, made) => {
    const shown = editing([quote(list(item("", { key: "k", blockId: "one" })))]);
    cursorIn(shown, "");
    type(shown, "/");
    pickSlashRow(shown, slashMenuOf(shown).state!.range, row(name));
    expect(outline(shown)).toEqual([`blockquote(${made})`]);
    expect(shown.state.selection.$from.parent.attrs.blockId).toBe("one");
  });

  it("keeps an empty bullet that has bullets under it when picking a type in a quote", () => {
    const shown = editing([quote(list(item("", {}, list(item("1"))), item("2")))]);
    cursorIn(shown, "");
    const before = shown.state.doc;
    type(shown, "/");
    pickSlashRow(shown, slashMenuOf(shown).state!.range, row("Heading 2"));
    expect(outline(shown)).toEqual([
      "blockquote(bulletList(listItem(, bulletList(listItem(1))), listItem(2)), heading(|))",
    ]);
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.toJSON()).toEqual(before.toJSON());
  });

  it("changes only the line when picking a type in a quote in a to-do", () => {
    for (const [name, made] of ROWS) {
      const shown = editing([list(item("A", { checked: false }, quote(words("1"))), item("B"))]);
      cursorIn(shown, "1");
      press(shown, "Enter");
      shown.view.dispatch(closeHistory(shown.state.tr));
      const before = shown.state.doc;
      type(shown, "/");
      pickSlashRow(shown, slashMenuOf(shown).state!.range, row(name));
      // Quote leaves a line of a quote as it is.
      const line = name === "Quote" ? "|" : made;
      expect([name, ...outline(shown)]).toEqual([
        name,
        `bulletList(listItem[ ](A, blockquote(1, ${line})), listItem(B))`,
      ]);
      undo(shown.state, shown.view.dispatch);
      expect([name, shown.state.doc.toJSON()]).toEqual([name, before.toJSON()]);
    }
  });

  describe("adding a block from the phone toolbar", () => {
    it.each(ROWS)("adds %s below the current block in one undo step", (name, expected) => {
      const shown = editing([words("A"), words("B")]);
      // Typing just before stays, and so does the block when what's typed in it is undone.
      type(shown, "a");
      const before = shown.state.doc;
      expect(addRowBelow(shown, row(name))).toBe(true);
      expect(outline(shown)).toEqual(["Aa", expected, "B"]);
      expect(slashMenuOf(shown).state).toBeNull();
      const added = shown.state.doc;
      type(shown, "x");
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(added)).toBe(true);
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(before)).toBe(true);
    });

    it.each(ROWS)("replaces an empty block with %s", (name, expected) => {
      const shown = editing([paragraph(), words("B")]);
      const before = shown.state.doc;
      addRowBelow(shown, row(name));
      expect(outline(shown)).toEqual([expected, "B"]);
      if (name === "Text") return;
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(before)).toBe(true);
    });

    it("adds a divider and moves the cursor past it in one undo step", () => {
      const shown = editing([words("A"), words("B")]);
      const before = shown.state.doc;
      addRowBelow(shown, row("Divider"));
      expect(shapes(shown).slice(0, 2)).toEqual(["paragraph:A", "horizontalRule:"]);
      expect(shown.state.selection.$from.parent.isTextblock).toBe(true);
      expect(shown.state.selection.from).toBeGreaterThan(4);
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(before)).toBe(true);
    });

    const table: JSONContent = {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [{ type: "tableHeader", content: [words("Cell")] }],
        },
      ],
    };
    it.each<[string, JSONContent, string]>([
      ["a callout when the cursor is in its title", callout, "Title"],
      ["a table when the cursor is in a cell", table, "Cell"],
      ["a code block", { type: "nidoCode", content: [text("let a")] }, "let a"],
      ["a quote", { type: "blockquote", content: [words("A")] }, "A"],
    ])("inserts a block below %s", (_name, block, at) => {
      const shown = editing([block, words("After.")]);
      cursorIn(shown, at);
      const before = shown.state.doc;
      const blocks = blocksToAddBelow(shown.state)!;
      expect(inCallout(shown.state, blocks.from)).toBe(false);
      addRowBelow(shown, row("Callout"));
      expect(outline(shown).slice(1)).toEqual(["callout(calloutTitle(), |)", "After."]);
      expect(shown.state.doc.child(0).eq(before.child(0))).toBe(true);
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(before)).toBe(true);
    });

    it("adds a block inside the callout body and omits Callout from the menu", () => {
      const shown = editing([callout]);
      cursorIn(shown, "Body.");
      expect(inCallout(shown.state, blocksToAddBelow(shown.state)!.from)).toBe(true);
      addRowBelow(shown, row("Heading 2"));
      expect(outline(shown)).toEqual(["callout(calloutTitle(Title), Body., heading(|))"]);
    });
  });

  describe("adding a block from a list with the phone toolbar", () => {
    const numbers = (...content: JSONContent[]): JSONContent => ({ type: "orderedList", content });
    const cell = { type: "tableHeader", content: [words("Cell")] };
    const table: JSONContent = { type: "table", content: [{ type: "tableRow", content: [cell] }] };
    const quote = (...content: JSONContent[]): JSONContent => ({ type: "blockquote", content });
    const inBody: JSONContent = {
      type: "callout",
      attrs: { kind: "tip" },
      content: [{ type: "calloutTitle", content: [text("Title")] }, list(item("A"), item("B"))],
    };
    const CALLOUT = "callout(calloutTitle(Title), Body.)";
    const CELL = "table(tableRow(tableHeader(Cell)))";

    /** A list with the cursor at some text, and the page after adding each kind of block. */
    type Place = {
      page: JSONContent[];
      at: string;
      bullet: string[];
      toDo: string[];
      /** The page with `*` where every other block goes, a numbered list among them. */
      below: string[];
    };
    const PLACES: Record<string, Place> = {
      "a bullet": {
        page: [list(item("A"), item("B")), words("After.")],
        at: "A",
        bullet: ["bulletList(listItem(A), listItem(|), listItem(B))", "After."],
        toDo: ["bulletList(listItem(A), listItem[ ](|), listItem(B))", "After."],
        below: ["bulletList(listItem(A), listItem(B))", "*", "After."],
      },
      "a nested bullet": {
        page: [list(item("A", {}, list(item("A1"), item("A2"))), item("B"))],
        at: "A1",
        bullet: [
          "bulletList(listItem(A, bulletList(listItem(A1), listItem(|), listItem(A2))), listItem(B))",
        ],
        toDo: [
          "bulletList(listItem(A, bulletList(listItem(A1), listItem[ ](|), listItem(A2))), listItem(B))",
        ],
        below: [
          "bulletList(listItem(A, bulletList(listItem(A1), listItem(A2))), listItem(B))",
          "*",
        ],
      },
      "a bullet in a callout": {
        page: [inBody, words("After.")],
        at: "A",
        bullet: [
          "callout(calloutTitle(Title), bulletList(listItem(A), listItem(|), listItem(B)))",
          "After.",
        ],
        toDo: [
          "callout(calloutTitle(Title), bulletList(listItem(A), listItem[ ](|), listItem(B)))",
          "After.",
        ],
        below: ["callout(calloutTitle(Title), bulletList(listItem(A), listItem(B)), *)", "After."],
      },
      "a table in a bullet": {
        page: [list(item("A", {}, table), item("B"))],
        at: "Cell",
        bullet: [`bulletList(listItem(A, ${CELL}), listItem(|), listItem(B))`],
        toDo: [`bulletList(listItem(A, ${CELL}), listItem[ ](|), listItem(B))`],
        below: [`bulletList(listItem(A, ${CELL}), listItem(B))`, "*"],
      },
      "a bullet in a quote": {
        page: [quote(list(item("A"), item("B"))), words("After.")],
        at: "A",
        bullet: ["blockquote(bulletList(listItem(A), listItem(|), listItem(B)))", "After."],
        toDo: ["blockquote(bulletList(listItem(A), listItem[ ](|), listItem(B)))", "After."],
        below: ["blockquote(bulletList(listItem(A), listItem(B)), *)", "After."],
      },
      "a quote in a bullet": {
        page: [list(item("A", {}, quote(words("Q"))), item("B"))],
        at: "Q",
        bullet: ["bulletList(listItem(A, blockquote(Q)), listItem(|), listItem(B))"],
        toDo: ["bulletList(listItem(A, blockquote(Q)), listItem[ ](|), listItem(B))"],
        below: ["bulletList(listItem(A, blockquote(Q)), listItem(B))", "*"],
      },
      "a callout in a quote in a bullet": {
        page: [list(item("A", {}, quote(callout)), item("B"))],
        at: "Body.",
        bullet: [`bulletList(listItem(A, blockquote(${CALLOUT})), listItem(|), listItem(B))`],
        toDo: [`bulletList(listItem(A, blockquote(${CALLOUT})), listItem[ ](|), listItem(B))`],
        below: [`bulletList(listItem(A, blockquote(${CALLOUT})), listItem(B))`, "*"],
      },
      "a callout in a bullet in a quote": {
        page: [quote(list(item("A", {}, callout), item("B"))), words("After.")],
        at: "Body.",
        bullet: [
          `blockquote(bulletList(listItem(A, ${CALLOUT}), listItem(|), listItem(B)))`,
          "After.",
        ],
        toDo: [
          `blockquote(bulletList(listItem(A, ${CALLOUT}), listItem[ ](|), listItem(B)))`,
          "After.",
        ],
        below: [`blockquote(bulletList(listItem(A, ${CALLOUT}), listItem(B)), *)`, "After."],
      },
      "an empty bullet between others": {
        page: [list(item("A"), item(""), item("B"))],
        at: "",
        bullet: ["bulletList(listItem(A), listItem(|), listItem(B))"],
        toDo: ["bulletList(listItem(A), listItem[ ](|), listItem(B))"],
        below: ["bulletList(listItem(A), listItem(B))", "*"],
      },
      "the only bullet, empty": {
        page: [words("Above."), list(item("")), words("After.")],
        at: "",
        bullet: ["Above.", "bulletList(listItem(|))", "After."],
        toDo: ["Above.", "bulletList(listItem[ ](|))", "After."],
        below: ["Above.", "*", "After."],
      },
    };
    const OTHERS: [string, string][] = [
      ["Text", "|"],
      ["Heading 1", "heading(|)"],
      ["Numbered list", "orderedList(listItem(|))"],
      ["Quote", "blockquote(|)"],
      ["Code block", "nidoCode(|)"],
      ["Callout", "callout(calloutTitle(), |)"],
      [
        "Table",
        `table(${["tableHeader(|), tableHeader(), tableHeader()", ...Array<string>(2).fill("tableCell(), tableCell(), tableCell()")].map((cells) => `tableRow(${cells})`).join(", ")})`,
      ],
    ];

    /** Adds `name` at `place`, expects `outline`, then expects one undo to restore the page. */
    const adds = (place: Place, name: string, expected: string[]) => {
      const shown = editing(place.page);
      cursorIn(shown, place.at);
      const before = shown.state.doc;
      expect(addRowBelow(shown, row(name))).toBe(true);
      expect(outline(shown)).toEqual(expected);
      if (shown.state.doc.eq(before)) return;
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(before)).toBe(true);
    };

    describe.each(Object.entries(PLACES))("from %s", (_name, place) => {
      it("adds a bullet to the same list", () => adds(place, "Bulleted list", place.bullet));
      it("adds a to-do to the same list", () => adds(place, "To-do", place.toDo));
      it.each(OTHERS)("adds %s below the whole list", (name, block) => {
        // In a quote, Quote adds a line of that quote.
        const made = name === "Quote" && place.page[0]?.type === "blockquote" ? "|" : block;
        adds(
          place,
          name,
          place.below.map((line) => line.replace("*", made)),
        );
      });
      it("adds a divider below the whole list", () => {
        const shown = editing(place.page);
        cursorIn(shown, place.at);
        const before = shown.state.doc;
        addRowBelow(shown, row("Divider"));
        const index = place.below.findIndex((line) => line.includes("*"));
        const [list] = place.below[index]!.split("*");
        expect(outline(shown).slice(0, index)).toEqual(place.below.slice(0, index));
        expect(outline(shown)[index]).toContain(`${list}horizontalRule()`);
        undo(shown.state, shown.view.dispatch);
        expect(shown.state.doc.eq(before)).toBe(true);
      });
    });

    it("keeps the numbers of a numbered list, and starts a bulleted list below it", () => {
      const page = [numbers(item("A"), item("B"))];
      const place = { page, at: "A", bullet: [], toDo: [], below: [] };
      const two = "orderedList(listItem(A), listItem(B))";
      adds(place, "Numbered list", ["orderedList(listItem(A), listItem(|), listItem(B))"]);
      adds(place, "To-do", ["orderedList(listItem(A), listItem[ ](|), listItem(B))"]);
      adds(place, "Bulleted list", [two, "bulletList(listItem(|))"]);
    });

    it("adds a numbered item at the end of a numbered list that holds the bullet", () => {
      const page = [numbers(item("A", {}, list(item("A1"))), item("B"))];
      adds({ page, at: "A1", bullet: [], toDo: [], below: [] }, "Numbered list", [
        "orderedList(listItem(A, bulletList(listItem(A1))), listItem(B), listItem(|))",
      ]);
    });

    it("adds blocks below the last of several selected bullets, and below their list", () => {
      for (const [name, expected] of [
        ["To-do", ["bulletList(listItem(A), listItem(B), listItem[ ](|), listItem(C))"]],
        ["Text", ["bulletList(listItem(A), listItem(B), listItem(C))", "|"]],
      ] as const) {
        const shown = editing([list(item("A"), item("B"), item("C"))]);
        const before = shown.state.doc;
        shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(before, 3, 9)));
        addRowBelow(shown, row(name));
        expect(outline(shown)).toEqual(expected);
        undo(shown.state, shown.view.dispatch);
        expect(shown.state.doc.eq(before)).toBe(true);
      }
    });

    it("keeps a block added in the body of a callout in a bullet, and not one from its title", () => {
      const page = [list(item("A", {}, callout), item("B"))];
      const held = "bulletList(listItem(A, callout(calloutTitle(Title), Body.";
      const place = { page, bullet: [], toDo: [], below: [] };
      adds({ ...place, at: "Body." }, "Heading 1", [`${held}, heading(|))), listItem(B))`]);
      adds({ ...place, at: "Title" }, "Heading 1", [`${held})), listItem(B))`, "heading(|)"]);
    });

    describe.each<[string, JSONContent[], string, string]>([
      [
        "the body of a callout in a bullet",
        [list(item("A", {}, callout), item("B"))],
        "Body.",
        "bulletList(listItem(A, callout(calloutTitle(Title), Body., *)), listItem(B))",
      ],
      [
        "the body of a callout in a numbered to-do",
        [numbers(item("A", { checked: false }, callout), item("B"))],
        "Body.",
        "orderedList(listItem[ ](A, callout(calloutTitle(Title), Body., *)), listItem(B))",
      ],
      [
        "a list in a callout in a bullet",
        [list(item("X", {}, inBody), item("Y"))],
        "B",
        "bulletList(listItem(X, callout(calloutTitle(Title), bulletList(listItem(A), listItem(B)), *)), listItem(Y))",
      ],
      [
        "a list in a quote in a bullet",
        [list(item("X", {}, quote(list(item("A"), item("B")))), item("Y"))],
        "B",
        "bulletList(listItem(X, blockquote(bulletList(listItem(A), listItem(B)), *)), listItem(Y))",
      ],
      [
        "a numbered list in a quote in a bullet",
        [list(item("X", {}, quote(numbers(item("A"), item("B")))), item("Y"))],
        "B",
        "bulletList(listItem(X, blockquote(orderedList(listItem(A), listItem(B)), *)), listItem(Y))",
      ],
      [
        "a list in a callout in a quote",
        [quote(inBody, words("Q"))],
        "B",
        "blockquote(callout(calloutTitle(Title), bulletList(listItem(A), listItem(B)), *), Q)",
      ],
    ])("from %s", (_name, page, at, outside) => {
      const place = { page, at, bullet: [], toDo: [], below: [] };
      const inList = at === "B";
      const same = outside.includes("orderedList(listItem(A), listItem(B))")
        ? "Numbered list"
        : "Bulleted list";
      it.each(ROWS)("keeps %s in the same callout or quote", (name, made) => {
        // The editor keeps a callout out of another one.
        if (name === "Callout" && outside.includes("callout(")) return;
        const box = name === "To-do" ? "[ ]" : "";
        if (inList && (name === same || name === "To-do")) {
          adds(place, name, [
            outside.replace("listItem(B)), *", `listItem(B), listItem${box}(|))`),
          ]);
          return;
        }
        const inQuote = /blockquote\((bullet|ordered)List/.test(outside);
        adds(place, name, [outside.replace("*", name === "Quote" && inQuote ? "|" : made)]);
      });
    });

    describe.each<[string, (callout: JSONContent) => JSONContent, string]>([
      ["a callout", (inside) => inside, "*"],
      [
        "a callout in a bullet",
        (inside) => list(item("A", {}, inside), item("B")),
        "bulletList(listItem(A, *), listItem(B))",
      ],
    ])("from an empty heading in %s", (_name, around, outside) => {
      it.each(ROWS)("replaces it with %s", (name, made) => {
        // The editor keeps a callout out of another one.
        if (name === "Callout") return;
        const heading = { type: "heading", attrs: { level: 2 } };
        const page = [around({ ...callout, content: [...callout.content!, heading] })];
        const expected = outside.replace("*", `callout(calloutTitle(Title), Body., ${made})`);
        adds({ page, at: "", bullet: [], toDo: [], below: [] }, name, [expected]);
      });
    });

    it.each([
      "Text",
      "Heading 1",
      "Bulleted list",
      "Numbered list",
      "To-do",
      "Quote",
      "Code block",
    ])("keeps an empty heading's ID in the saved file when replacing it with %s", (name) => {
      const id = "01900000-0000-7000-8000-00000000000a";
      const marker = `<!-- nido:block-id=${id} -->\n`;
      const heading = { type: "heading", attrs: { level: 2, key: "b0", blockId: id } };
      const shown = editing([heading]);
      const start = shown.state.doc;
      addRowBelow(shown, row(name));
      type(shown, "New");
      const saved = textWithEdits(`${marker}##\n`, pageEditsSince(start, shown.state.doc));
      // A quote's line has the ID, as with the Quote key.
      expect(saved).toContain(name === "Quote" ? `> ${marker}> New` : marker);
      expect(saved).toContain("New");

      const inside = editing([{ ...callout, content: [...callout.content!, heading] }]);
      cursorIn(inside, "");
      addRowBelow(inside, row(name));
      const kept: unknown[] = [];
      inside.state.doc.descendants((node) => void kept.push(node.attrs.blockId));
      expect(kept.filter((value) => value === id)).toHaveLength(1);
    });

    it("replaces an empty heading in a callout in a bullet with a divider", () => {
      const heading = { type: "heading", attrs: { level: 2 } };
      const inside = { ...callout, content: [...callout.content!, heading] };
      const shown = editing([list(item("A", {}, inside), item("B"))]);
      cursorIn(shown, "");
      const before = shown.state.doc;
      addRowBelow(shown, row("Divider"));
      expect(outline(shown)).toEqual([
        "bulletList(listItem(A, callout(calloutTitle(Title), Body., horizontalRule(), |)), listItem(B))",
      ]);
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(before)).toBe(true);
    });

    it("joins a new list with one of its kind beside it in a callout in a bullet", () => {
      const body = (...content: JSONContent[]): JSONContent => ({
        ...callout,
        content: [callout.content![0]!, ...content],
      });
      const held = (inside: string) => [
        `bulletList(listItem(A, callout(calloutTitle(Title), ${inside})))`,
      ];
      const place = { bullet: [], toDo: [], below: [] };
      const from = (at: string, ...content: JSONContent[]) => ({
        ...place,
        page: [list(item("A", {}, body(...content)))],
        at,
      });
      const one = list(item("1"));
      const two = list(item("2"));
      adds(
        from("Body.", words("Body."), one),
        "Bulleted list",
        held("Body., bulletList(listItem(|), listItem(1))"),
      );
      adds(from("", one, paragraph()), "To-do", held("bulletList(listItem(1), listItem[ ](|))"));
      adds(
        from("", one, paragraph(), two),
        "Bulleted list",
        held("bulletList(listItem(1), listItem(|), listItem(2))"),
      );
    });

    it("adds a block below a divider selected in a callout", () => {
      const inside = { ...callout, content: [...callout.content!, { type: "horizontalRule" }] };
      const shown = editing([inside]);
      const at = shown.state.doc.content.size - 2;
      shown.view.dispatch(shown.state.tr.setSelection(NodeSelection.create(shown.state.doc, at)));
      addRowBelow(shown, row("Heading 1"));
      expect(outline(shown)).toEqual([
        "callout(calloutTitle(Title), Body., horizontalRule(), heading(|))",
      ]);
    });

    it("adds an item without a box below a to-do, and one with an empty box below a ticked one", () => {
      const page = [list(item("A", { checked: true }))];
      const place = { page, at: "A", bullet: [], toDo: [], below: [] };
      adds(place, "Bulleted list", ["bulletList(listItem[x](A), listItem(|))"]);
      adds(place, "To-do", ["bulletList(listItem[x](A), listItem[ ](|))"]);
    });
  });

  it("undoes a block picked below a selected divider on a phone in one step", () => {
    for (const name of ["Heading 1", "To-do", "Table", "Text"]) {
      const shown = editing([words("A"), { type: "horizontalRule" }, words("B")]);
      shown.view.dispatch(shown.state.tr.setSelection(NodeSelection.create(shown.state.doc, 3)));
      const before = shown.state.doc;
      addBlockBeside(shown, blocksToAddBelow(shown.state)!, false, true);
      expect(outline(shown)).toEqual(["A", "horizontalRule()", "|", "B"]);
      pickSlashRow(shown, slashMenuOf(shown).state!.range, row(name));
      expect(slashMenuOf(shown).state).toBeNull();
      expect(outline(shown)).toHaveLength(4);
      undo(shown.state, shown.view.dispatch);
      expect(shown.state.doc.eq(before)).toBe(true);
    }
  });

  it("keeps earlier typing when it reuses an empty block and one undo is asked for", () => {
    const shown = editing([words("A"), paragraph()], 1);
    shown.view.dispatch(shown.state.tr.insertText("Typed. ", 1));
    addBlockBeside(shown, blocksToAddBelow(shown.state)!, false, true);
    pickSlashRow(shown, slashMenuOf(shown).state!.range, row("Quote"));
    expect(outline(shown)).toEqual(["Typed. A", "blockquote(|)"]);
  });

  it('ignores Enter held on the "+" until it\'s released, then takes a new one', () => {
    const shown = editing([paragraph("Above.")]);
    add(shown, "Above.");
    const store = slashMenuOf(shown);
    const taken: boolean[] = [];
    const enter = (repeat: boolean) => {
      const event = new KeyboardEvent("keydown", { key: "Enter", repeat, cancelable: true });
      shown.view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    };
    // The first repeats can come before the menu is drawn.
    expect(enter(true)).toBe(true);
    store.keyDown = ({ repeat }) => {
      taken.push(repeat);
      return true;
    };
    expect(enter(true)).toBe(true);
    expect(taken).toEqual([]);
    expect(store.state).not.toBeNull();
    expect(shapes(shown)).toEqual(["paragraph:Above.", "paragraph:"]);
    enter(false);
    expect(taken).toEqual([false]);
  });

  it("leaves only the empty line when Escape closes the menu", () => {
    const shown = editing([paragraph("Above.")]);
    add(shown, "Above.");
    press(shown, "Escape");
    expect(slashMenuOf(shown).state).toBeNull();
    expect(shapes(shown)).toEqual(["paragraph:Above.", "paragraph:"]);
  });

  it("stays open when a save finishes, and closes when the line moves or something is typed", () => {
    const stays = (change: (shown: Editor) => Transaction) => {
      const shown = editing([paragraph("Above.", { key: "b0" })]);
      add(shown, "Above.");
      return !closesUntypedMenu(shown, change(shown));
    };
    // A save's answer changes keys only, or puts the empty line back where it was.
    expect(stays(({ state }) => fromCore(state.tr.setNodeAttribute(0, "key", "b7")))).toBe(true);
    const putBack = ({ state }: Editor) => {
      const { tr, doc, schema } = state;
      const line = doc.child(0).nodeSize;
      tr.delete(line, doc.content.size).insert(line, schema.nodes.paragraph!.create());
      return fromCore(tr.setSelection(TextSelection.create(tr.doc, line + 1)));
    };
    expect(stays(putBack)).toBe(true);
    expect(stays(({ state }) => fromCore(state.tr.insertText("Outside. ", 1)))).toBe(false);
    expect(stays(({ state }) => state.tr.insertText("a"))).toBe(false);
    expect(stays(({ state }) => state.tr.setSelection(TextSelection.create(state.doc, 1)))).toBe(
      false,
    );
  });

  it("makes the picked block there", () => {
    const shown = editing([paragraph("Above.")]);
    add(shown, "Above.");
    expect(pickSlashRow(shown, slashMenuOf(shown).state!.range, row("Heading 2"))).toBe(true);
    expect(shapes(shown)).toEqual(["paragraph:Above.", "heading:"]);
  });

  it("closes when Text is picked, though the line is text already", () => {
    const shown = editing([paragraph("Above.")]);
    add(shown, "Above.");
    pickSlashRow(shown, slashMenuOf(shown).state!.range, row("Text"));
    expect(slashMenuOf(shown).state).toBeNull();
    expect(shapes(shown)).toEqual(["paragraph:Above.", "paragraph:"]);
  });
});
