import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageExtensions } from "./page-schema";
import { PageKeys } from "./page-keys";
import { PageTyping } from "./page-typing";
import { HEADING_ROWS, SLASH_ROWS, slashMatches, type SlashBlockRow } from "./slash-menu-items";
import { inCallout, openBlockTypes, pickSlashRow, SlashMenu, slashMenuOf } from "./slash-menu";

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
    ["To-do", "taskList"],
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
    ["Bulleted list", "bulletList", "listItem"],
    ["Numbered list", "orderedList", "listItem"],
    ["To-do", "taskList", "taskItem"],
    ["Quote", "blockquote", null],
  ])(
    "%s picked in an empty block of its own kind leaves that block as it is",
    (name, kind, item) => {
      const inner = paragraph("", { key: "b1", blockId: "plan" });
      const listItem: JSONContent | null =
        item === "taskItem"
          ? { type: item, attrs: { checked: false }, content: [inner] }
          : item
            ? { type: item, content: [inner] }
            : null;
      const block: JSONContent = { type: kind, content: [listItem ?? inner] };
      const shown = editing([paragraph("Above."), block, paragraph("Below.")], 1);
      type(shown, "/");
      const { state } = slashMenuOf(shown);
      if (!state) throw new Error("The menu isn't open");
      expect(pickSlashRow(shown, state.range, row(name))).toBe(true);
      expect(shown.state.doc.childCount).toBe(3);
      expect(shown.state.doc.child(1).type.name).toBe(kind);
      expect(shown.state.doc.child(1).textContent).toBe("");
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

  it("Callout picked from the phone bar's block-type list makes the paragraph a note, its text the body", () => {
    const shown = editing([paragraph("Above."), paragraph("Leave by eight.")], 1);
    openBlockTypes(shown, row("Text"));
    const { state } = slashMenuOf(shown);
    if (!state) throw new Error("The list isn't open");
    expect(pickSlashRow(shown, state.range, row("Callout"))).toBe(true);
    const callout = shown.state.doc.child(1);
    expect(callout.attrs.kind).toBe("note");
    expect(
      callout.content.content.map((child) => `${child.type.name}:${child.textContent}`),
    ).toEqual(["calloutTitle:", "paragraph:Leave by eight."]);
    expect(shown.state.doc.childCount).toBe(2);
    expect(shown.state.selection.$from.parentOffset).toBe("Leave by eight.".length);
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
