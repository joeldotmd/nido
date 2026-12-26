import type { BlockData, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { deleteSelection, joinBackward, splitBlock } from "@tiptap/pm/commands";
import { undo } from "@tiptap/pm/history";
import {
  AllSelection,
  NodeSelection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageEditsSince } from "./page-edits";
import { pageExtensions } from "./page-schema";
import {
  deleteWidened,
  PageTyping,
  selectBeside,
  typeText,
  typedAtCursor,
  widenedOverLocked,
} from "./page-typing";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
function block(
  key: string,
  data: BlockData,
  children: PageBlock[] = [],
  range = noRange,
): PageBlock {
  return { key, id: null, range, byteRange: range, contentRange: range, data, children };
}
const p = (key: string, words: string) => block(key, { type: "paragraph", inline: [text(words)] });

const table = "| a | b |\n| - | - |\n| 1 | 2 |";

/** Paragraphs around a table, a list, a quote, a code block and a divider. */
function page(): PageDocument {
  const pageText = `above\n\n${table}\n\nbelow\n\n- item\n\n> quoted\n\nafter\n\n\`\`\`\ncode\n\`\`\`\n\nlast\n\n---\n\nend\n`;
  const tableStart = pageText.indexOf("|");
  const tableData: BlockData = {
    type: "table",
    align: [null, null],
    editable: false,
    rows: [
      [[text("a")], [text("b")]],
      [[text("1")], [text("2")]],
    ],
  };
  return {
    schema: "nido.page-document.v1",
    pageId: "id",
    revision: "r",
    text: pageText,
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks: [
      p("b0", "above"),
      block("b1", tableData, [], { start: tableStart, end: tableStart + table.length }),
      p("b2", "below"),
      block("b3", { type: "list", ordered: false, start: null, marker: "-" }, [
        block("b3.0", { type: "list-item", checked: null, inline: [text("item")] }),
      ]),
      block("b4", { type: "quote" }, [p("b4.0", "quoted")]),
      p("b5", "after"),
      block("b6", { type: "code", lang: null, text: "code" }),
      p("b7", "last"),
      block("b8", { type: "thematic-break" }),
      p("b9", "end"),
    ],
  };
}

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(document = page()) {
  editor = new Editor({
    extensions: [...pageExtensions(), PageTyping],
    content: pageDocumentToTiptap(document, links),
    enableInputRules: false,
    enablePasteRules: false,
  });
  return editor;
}

/**
 * The editor's state, with its plugins (the rule and undo among them), changed by the commands
 * alone: the test's DOM would read a block selected as a whole back as text inside it, which a
 * browser doesn't. The journeys press these keys in a browser.
 */
function typing(document = page()) {
  let state: EditorState = editing(document).state;
  const dispatch = (transaction: Transaction) => {
    state = state.applyTransaction(transaction).state;
  };
  return {
    get state() {
      return state;
    },
    dispatch,
    /** The position just after `needle`, or before it with `before`. */
    at(needle: string, before = false): number {
      let found: number | null = null;
      state.doc.descendants((node, position) => {
        if (found !== null || !node.isText) return found === null;
        const index = (node.text ?? "").indexOf(needle);
        if (index >= 0) found = position + index + (before ? 0 : needle.length);
        return true;
      });
      if (found === null) throw new Error(`No "${needle}"`);
      return found;
    },
    select(from: number, to = from) {
      dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
    },
    /** Types `words` over `from` to `to` as a keystroke does: through the rule first. */
    type(from: number, to: number, words: string) {
      if (!typeText(state, dispatch, from, to, words)) {
        dispatch(state.tr.insertText(words, from, to));
      }
    },
    backspace() {
      return (
        deleteWidened(state, dispatch) ||
        selectBeside(state, dispatch, "before") ||
        deleteSelection(state, dispatch)
      );
    },
    delete() {
      return (
        deleteWidened(state, dispatch) ||
        selectBeside(state, dispatch, "after") ||
        deleteSelection(state, dispatch)
      );
    },
    undo: () => undo(state, dispatch),
    /** The top-level blocks' types. */
    blocks() {
      const types: string[] = [];
      state.doc.forEach((node) => types.push(node.type.name));
      return types;
    },
  };
}

const selectedType = (state: EditorState) =>
  state.selection instanceof NodeSelection ? state.selection.node.type.name : null;

describe("typing in a Page", () => {
  it("a paragraph, a list item, a quote and a code block take typing", () => {
    const page = typing();
    for (const needle of ["above", "item", "quoted", "code"]) {
      page.type(page.at(needle), page.at(needle), "!");
    }
    expect([0, 3, 4, 6].map((index) => page.state.doc.child(index).textContent)).toEqual([
      "above!",
      "item!",
      "quoted!",
      "code!",
    ]);
  });

  it("typing in a table cell changes nothing", () => {
    const page = typing();
    const before = page.state.doc;
    page.type(page.at("1"), page.at("1"), "x");
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("select all and a letter: everything goes, and undo brings every block back", () => {
    const page = typing();
    const before = page.state.doc;
    page.dispatch(page.state.tr.setSelection(new AllSelection(page.state.doc)));
    page.type(0, page.state.doc.content.size, "x");
    expect(page.blocks()).toEqual(["paragraph"]);
    expect(page.state.doc.textContent).toBe("x");
    page.undo();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("a selection from a paragraph into a table takes the whole table on Backspace; undo brings both back", () => {
    const page = typing();
    const before = page.state.doc;
    page.select(page.at("abo"), page.at("1"));
    page.backspace();
    expect(page.blocks()).toEqual([
      "paragraph",
      "paragraph",
      "bulletList",
      "blockquote",
      "paragraph",
      "nidoCode",
      "paragraph",
      "horizontalRule",
      "paragraph",
    ]);
    expect(page.state.doc.child(0).textContent).toBe("abo");
    page.undo();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("typing over such a selection takes the whole table too", () => {
    const page = typing();
    page.type(page.at("abo"), page.at("1"), "x");
    expect(page.blocks().slice(0, 2)).toEqual(["paragraph", "paragraph"]);
    expect(page.state.doc.child(0).textContent).toBe("abox");
  });

  it("a deletion that reaches into a table without the rule's help is dropped", () => {
    const page = typing();
    const before = page.state.doc;
    page.dispatch(page.state.tr.delete(page.at("abo"), page.at("1")));
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("the first Backspace right below a table selects it, the second removes it, undo brings it back", () => {
    const page = typing();
    const before = page.state.doc;
    page.select(page.at("below", true));
    page.backspace();
    expect(selectedType(page.state)).toBe("table");
    expect(page.state.doc.eq(before)).toBe(true);
    page.backspace();
    expect(page.blocks()).not.toContain("table");
    page.undo();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("the first Delete right above a table selects it, and so does Backspace below a divider", () => {
    const page = typing();
    page.select(page.at("above"));
    page.delete();
    expect(selectedType(page.state)).toBe("table");
    page.select(page.at("end", true));
    page.backspace();
    expect(selectedType(page.state)).toBe("horizontalRule");
  });

  it("the first Delete right above a divider selects it, the second removes it, undo brings it back", () => {
    const page = typing();
    const before = page.state.doc;
    page.select(page.at("last"));
    page.delete();
    expect(selectedType(page.state)).toBe("horizontalRule");
    page.delete();
    expect(page.blocks().slice(-2)).toEqual(["paragraph", "paragraph"]);
    page.undo();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("Backspace below a list or a quote is left to the editor kit", () => {
    const page = typing();
    page.select(page.at("after", true));
    expect(selectBeside(page.state, page.dispatch, "before")).toBe(false);
    page.select(page.at("below"));
    expect(selectBeside(page.state, page.dispatch, "after")).toBe(false);
  });

  it("a block selected as a whole: a letter does nothing", () => {
    const page = typing();
    const before = page.state.doc;
    page.select(page.at("below", true));
    page.backspace();
    const { from, to } = page.state.selection;
    page.type(from, to, "x");
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("the editor kit's own keys, read by the letter typed, do nothing (`page-keys.ts` has the Page's)", () => {
    const shown = editing();
    const before = shown.state.doc;
    shown.commands.setTextSelection({ from: 1, to: 4 });
    for (const key of ["Mod-b", "Mod-i", "Mod-Shift-b", "Mod-Alt-1"]) {
      shown.commands.keyboardShortcut(key);
    }
    expect(shown.state.doc.eq(before)).toBe(true);
  });
});

/** A paragraph, a callout with a title, a paragraph and a list, a paragraph, a named block, and a paragraph. */
function calloutPage(): PageDocument {
  return {
    ...page(),
    text: "before\n\n> [!NOTE] Title\n> first\n>\n> - noted\n\nbetween\n\n:::{details} More\nhidden\n:::\n\nafter\n",
    blocks: [
      p("b0", "before"),
      block("b1", { type: "callout", kind: "note", title: [text("Title")] }, [
        p("b1.0", "first"),
        block("b1.1", { type: "list", ordered: false, start: null, marker: "-" }, [
          block("b1.1.0", { type: "list-item", checked: null, inline: [text("noted")] }),
        ]),
      ]),
      p("b2", "between"),
      block("b3", { type: "colon-fence", name: "details", argument: "More" }, [
        p("b3.0", "hidden"),
      ]),
      p("b4", "after"),
    ],
  };
}

describe("typing in callouts", () => {
  it("a callout's body, a list in it and a named block's body take typing", () => {
    const page = typing(calloutPage());
    for (const needle of ["first", "noted", "hidden"]) {
      page.type(page.at(needle), page.at(needle), "!");
    }
    const callout = page.state.doc.child(1);
    expect([callout.child(1).textContent, callout.child(2).textContent]).toEqual([
      "first!",
      "noted!",
    ]);
    expect(page.state.doc.child(3).textContent).toBe("hidden!");
  });

  it("a callout's title takes typing; Enter in the middle of it does nothing; at its end, Enter starts the body", () => {
    const page = typing(calloutPage());
    page.type(page.at("Title"), page.at("Title"), "s");
    expect(page.state.doc.child(1).child(0).textContent).toBe("Titles");
    const before = page.state.doc;
    page.select(page.at("Tit"));
    splitBlock(page.state, page.dispatch);
    expect(page.state.doc.eq(before)).toBe(true);
    page.select(page.at("Titles"));
    splitBlock(page.state, page.dispatch);
    const callout = page.state.doc.child(1);
    expect(callout.child(0).textContent).toBe("Titles");
    expect([callout.child(1).type.name, callout.child(1).textContent]).toEqual(["paragraph", ""]);
    expect(callout.child(2).textContent).toBe("first");
  });

  it("a callout's whole title can be selected and typed over, and Backspace empties it", () => {
    const page = typing(calloutPage());
    page.type(page.at("Title", true), page.at("Title"), "Packing");
    expect(page.state.doc.child(1).child(0).textContent).toBe("Packing");
    page.select(page.at("Packing", true), page.at("Packing"));
    page.backspace();
    const callout = page.state.doc.child(1);
    expect([callout.child(0).type.name, callout.child(0).textContent]).toEqual([
      "calloutTitle",
      "",
    ]);
    expect(callout.child(1).textContent).toBe("first");
  });

  it("a deletion from a title into the body, or from the body into a title, is dropped", () => {
    const page = typing(calloutPage());
    const before = page.state.doc;
    page.select(page.at("Tit"), page.at("fi"));
    page.backspace();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("Backspace at the start of the body doesn't join it to the title", () => {
    const page = typing(calloutPage());
    const before = page.state.doc;
    page.select(page.at("first", true));
    joinBackward(page.state, page.dispatch);
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("a deletion from above into the body, which would take the title, is dropped", () => {
    const page = typing(calloutPage());
    const before = page.state.doc;
    page.select(page.at("bef"), page.at("fi"));
    page.backspace();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("a deletion from above into the body of a callout with one paragraph is dropped too", () => {
    const onePage = typing({
      ...page(),
      text: "Intro.\n\n> [!NOTE] Title here\n> Note body.\n",
      blocks: [
        p("b0", "Intro."),
        block("b1", { type: "callout", kind: "note", title: [text("Title here")] }, [
          p("b1.0", "Note body."),
        ]),
      ],
    });
    const before = onePage.state.doc;
    onePage.select(onePage.at("Int"), onePage.at("Note body.", true));
    onePage.backspace();
    expect(onePage.state.doc.eq(before)).toBe(true);
    onePage.type(onePage.at("Int"), onePage.at("Note body.", true), "x");
    expect(onePage.state.doc.eq(before)).toBe(true);
  });

  it("a selection over the whole callout removes it, and undo brings it back", () => {
    const page = typing(calloutPage());
    const before = page.state.doc;
    page.select(page.at("bef"), page.at("betw"));
    page.backspace();
    expect(page.blocks()).toEqual(["paragraph", "colonFence", "paragraph"]);
    expect(page.state.doc.child(0).textContent).toBe("befeen");
    page.undo();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("Backspace below a callout or a named block, or Delete above one, is left to the editor kit", () => {
    const page = typing(calloutPage());
    page.select(page.at("between", true));
    expect(selectBeside(page.state, page.dispatch, "before")).toBe(false);
    page.select(page.at("before"));
    expect(selectBeside(page.state, page.dispatch, "after")).toBe(false);
    page.select(page.at("after", true));
    expect(selectBeside(page.state, page.dispatch, "before")).toBe(false);
    page.select(page.at("between"));
    expect(selectBeside(page.state, page.dispatch, "after")).toBe(false);
  });

  it("a callout's label, a named block's label and its argument take no caret", () => {
    const shown = editing(calloutPage());
    const labels = [...shown.view.dom.querySelectorAll("aside > p")].map((label) => [
      label.textContent,
      label.getAttribute("contenteditable"),
    ]);
    expect(labels).toEqual([
      ["Note", "false"],
      ["Details", "false"],
      ["More", "false"],
    ]);
  });
});

/** A paragraph, then the callouts `callouts` (kind, title, body words), with `between` among them. */
function calloutsPage(...parts: Array<[string, string, string] | string>): PageDocument {
  return {
    ...page(),
    text: "",
    blocks: parts.map((part, index) =>
      typeof part === "string"
        ? p(`b${index}`, part)
        : block(
            `b${index}`,
            { type: "callout", kind: part[0], title: part[1] === "" ? [] : [text(part[1])] },
            [p(`b${index}.0`, part[2])],
          ),
    ),
  };
}

/** Presses `keys` with the cursor before or after `needle`, through the editor kit's keys. */
function pressAt(shown: Editor, needle: string, before: boolean, ...keys: string[]) {
  let found: number | null = null;
  shown.state.doc.descendants((node, position) => {
    if (found !== null || !node.isText) return found === null;
    const index = (node.text ?? "").indexOf(needle);
    if (index >= 0) found = position + index + (before ? 0 : needle.length);
    return true;
  });
  if (found === null) throw new Error(`No "${needle}"`);
  shown.commands.setTextSelection(found);
  for (const key of keys) shown.commands.keyboardShortcut(key);
}

/**
 * Backspace as a key press reaches the Page: what its keys dispatch goes to the view as it is,
 * the cursor and the undo steps with it.
 */
function backspace(shown: Editor) {
  const event = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
  shown.view.dom.dispatchEvent(event);
}

describe("keys at a callout's edges", () => {
  it("Shift+Enter in a title adds no line break: a title is one line", () => {
    const shown = editing(calloutsPage("Plain above.", ["note", "Title", "Body."]));
    const before = shown.state.doc;
    pressAt(shown, "Tit", false, "Shift-Enter");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("Ctrl/⌘+Enter in a title adds no line break either", () => {
    const shown = editing(calloutsPage("Plain above.", ["note", "Title", "Body."]));
    const before = shown.state.doc;
    pressAt(shown, "Title", false, "Mod-Enter");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("lines pasted into a title arrive as one line", () => {
    const shown = editing(calloutsPage("Plain above.", ["note", "Title", "Body."]));
    pressAt(shown, "Title", false);
    shown.view.pasteText(" for\nthe trip");
    const callout = shown.state.doc.child(1);
    expect(callout.child(0).textContent).toBe("Title for the trip");
    expect(callout.child(1).textContent).toBe("Body.");
  });

  it("a callout with no title has an empty title line, and what's typed there is its title", () => {
    const shown = editing(calloutsPage("Plain above.", ["note", "", "Body."]));
    const title = shown.state.doc.child(1).child(0);
    expect([title.type.name, title.textContent]).toEqual(["calloutTitle", ""]);
    shown.commands.setTextSelection(shown.state.doc.child(0).nodeSize + 2);
    shown.commands.insertContent("Heads up");
    expect(shown.state.doc.child(1).child(0).textContent).toBe("Heads up");
  });

  it("Backspace at the start of a title turns the callout into its blocks, the title first, the cursor at its start", () => {
    const shown = editing(calloutsPage("Plain above.", ["note", "Title", "Body."]));
    pressAt(shown, "Title", true);
    backspace(shown);
    const found: string[] = [];
    shown.state.doc.forEach((node) => found.push(`${node.type.name}:${node.textContent}`));
    expect(found).toEqual(["paragraph:Plain above.", "paragraph:Title", "paragraph:Body."]);
    const { $from } = shown.state.selection;
    expect([$from.parent.textContent, $from.parentOffset]).toEqual(["Title", 0]);
  });

  it("Backspace at the start of an empty title turns the callout into its body alone", () => {
    const shown = editing(calloutsPage("Plain above.", ["tip", "", "Body."]));
    shown.commands.setTextSelection(shown.state.doc.child(0).nodeSize + 2);
    backspace(shown);
    const found: string[] = [];
    shown.state.doc.forEach((node) => found.push(`${node.type.name}:${node.textContent}`));
    expect(found).toEqual(["paragraph:Plain above.", "paragraph:Body."]);
    expect(shown.state.selection.$from.parent.textContent).toBe("Body.");
  });

  it("turning a callout back is an undo step of its own, apart from what was typed before", () => {
    const shown = editing(calloutsPage("Plain above.", ["note", "Title", "Body."]));
    pressAt(shown, "Body.", false);
    shown.commands.insertContent("!");
    const typed = shown.state.doc;
    pressAt(shown, "Title", true);
    backspace(shown);
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(typed)).toBe(true);
  });

  it("Backspace twice at the start of a body with no title changes nothing", () => {
    const shown = editing(calloutsPage("Plain above.", ["note", "", "Body."]));
    const before = shown.state.doc;
    pressAt(shown, "Body.", true, "Backspace", "Backspace");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("Backspace at the start of a body right below another callout doesn't join the two", () => {
    const shown = editing(calloutsPage(["note", "", "First."], ["tip", "", "Second."]));
    const before = shown.state.doc;
    pressAt(shown, "Second.", true, "Backspace", "Backspace");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("Delete at the end of a callout's body with a callout right below doesn't join the two", () => {
    const shown = editing(calloutsPage(["note", "", "First."], ["tip", "", "Second."]));
    const before = shown.state.doc;
    pressAt(shown, "First.", false, "Delete");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("Backspace in the empty line of a callout with no title and no blocks takes the line away, the cursor to the title, and sends nothing", () => {
    const empty = calloutsPage("Plain above.", ["tip", "", ""]);
    empty.blocks[1] = { ...empty.blocks[1]!, children: [] };
    const shown = editing(empty);
    const start = shown.state.doc;
    const callout = start.child(1);
    expect(callout.content.content.map((child) => child.type.name)).toEqual([
      "calloutTitle",
      "paragraph",
    ]);
    // In the empty line, past the empty title.
    shown.commands.setTextSelection(start.child(0).nodeSize + 4);
    expect(shown.state.selection.$from.parent.type.name).toBe("paragraph");
    shown.commands.keyboardShortcut("Backspace");
    const after = shown.state.doc;
    expect(after.childCount).toBe(2);
    expect(after.child(1).content.content.map((child) => child.type.name)).toEqual([
      "calloutTitle",
    ]);
    expect(after.child(0).eq(start.child(0))).toBe(true);
    const { $from, empty: isCursor } = shown.state.selection;
    expect({ parent: $from.parent.type.name, isCursor }).toEqual({
      parent: "calloutTitle",
      isCursor: true,
    });
    expect(pageEditsSince(start, after)).toEqual([]);
  });

  it("Backspace in the empty line of a callout that is the Page's only block takes the line away too, and the next letter goes in its title", () => {
    const alone = calloutsPage(["tip", "", ""]);
    alone.blocks[0] = { ...alone.blocks[0]!, children: [] };
    const shown = editing(alone);
    shown.commands.setTextSelection(4);
    expect(shown.state.selection.$from.parent.type.name).toBe("paragraph");
    shown.commands.keyboardShortcut("Backspace");
    expect(shown.state.doc.childCount).toBe(1);
    expect(shown.state.selection.$from.parent.type.name).toBe("calloutTitle");
    shown.commands.insertContent("w");
    expect(shown.state.doc.child(0).type.name).toBe("callout");
    expect(shown.state.doc.child(0).child(0).textContent).toBe("w");
  });

  it("Backspace in an empty first line of a callout with no title but other words still changes nothing", () => {
    const page = calloutsPage("Plain above.", ["note", "", "Words."]);
    page.blocks[1] = { ...page.blocks[1]!, children: [p("b1.0", ""), p("b1.1", "Words.")] };
    const shown = editing(page);
    const before = shown.state.doc;
    // In the body's empty first line, past the empty title line.
    shown.commands.setTextSelection(before.child(0).nodeSize + 4);
    expect(shown.state.selection.$from.parent.type.name).toBe("paragraph");
    expect(shown.state.selection.$from.parent.textContent).toBe("");
    shown.commands.keyboardShortcut("Backspace");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("Delete at the end of a callout's body takes the paragraph below in, never the callout after it", () => {
    const shown = editing(
      calloutsPage(["tip", "", "First."], "Middle.", ["important", "", "Third."]),
    );
    pressAt(shown, "First.", false, "Delete", "Delete");
    const kinds: string[] = [];
    shown.state.doc.forEach((node) => kinds.push(node.type.name));
    expect(kinds).toEqual(["callout", "callout"]);
    expect(shown.state.doc.child(1).attrs.kind).toBe("important");
    expect(shown.state.doc.child(1).textContent).toBe("Third.");
  });
});

/** Paragraphs, and named blocks (name, body words) among them, as `calloutsPage` makes callouts. */
function namedPage(...parts: Array<[string, string] | string>): PageDocument {
  return {
    ...page(),
    text: "",
    blocks: parts.map((part, index) =>
      typeof part === "string"
        ? p(`b${index}`, part)
        : block(`b${index}`, { type: "colon-fence", name: part[0], argument: null }, [
            p(`b${index}.0`, part[1]),
          ]),
    ),
  };
}

const topTypes = (shown: Editor) => {
  const types: string[] = [];
  shown.state.doc.forEach((node) => types.push(node.type.name));
  return types;
};

describe("keys at a named block's edges", () => {
  it("Backspace twice at the start of its body changes nothing, not the paragraph above", () => {
    const shown = editing(namedPage("Plain above.", ["details", "Body."]));
    const before = shown.state.doc;
    pressAt(shown, "Body.", true, "Backspace", "Backspace");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("Backspace at the start of a body right below another named block doesn't join the two", () => {
    const shown = editing(namedPage(["details", "First."], ["aside", "Second."]));
    const before = shown.state.doc;
    pressAt(shown, "Second.", true, "Backspace", "Backspace");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("Delete at the end of its body with a named block right below doesn't join the two", () => {
    const shown = editing(namedPage(["details", "First."], ["aside", "Second."]));
    const before = shown.state.doc;
    pressAt(shown, "First.", false, "Delete");
    expect(shown.state.doc.eq(before)).toBe(true);
  });

  it("Delete at the end of its body takes the paragraph below in, never the named block after it", () => {
    const shown = editing(namedPage(["details", "First."], "Middle.", ["aside", "Third."]));
    pressAt(shown, "First.", false, "Delete", "Delete");
    expect(topTypes(shown)).toEqual(["colonFence", "colonFence"]);
    expect(shown.state.doc.child(0).textContent).toBe("First.Middle.");
    expect(shown.state.doc.child(1).attrs.name).toBe("aside");
    expect(shown.state.doc.child(1).textContent).toBe("Third.");
  });

  it("a deletion from above into its body is dropped: the body's first paragraph stays in it", () => {
    const page = typing(namedPage("Intro.", ["details", "Body."]));
    const before = page.state.doc;
    page.select(page.at("Int"), page.at("Bo"));
    page.backspace();
    expect(page.state.doc.eq(before)).toBe(true);
    page.type(page.at("Int"), page.at("Body.", true), "x");
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("a selection over the whole named block removes it, and undo brings it back", () => {
    const page = typing(namedPage("Intro.", ["details", "Body."], "After."));
    const before = page.state.doc;
    page.select(page.at("Int"), page.at("Af"));
    page.backspace();
    expect(page.blocks()).toEqual(["paragraph"]);
    expect(page.state.doc.textContent).toBe("Intter.");
    page.undo();
    expect(page.state.doc.eq(before)).toBe(true);
  });

  it("Backspace in the empty line of an empty named block takes the line away, and sends nothing", () => {
    const empty = namedPage("Plain above.", ["details", ""]);
    empty.blocks[1] = { ...empty.blocks[1]!, children: [] };
    const shown = editing(empty);
    const start = shown.state.doc;
    expect(start.child(1).childCount).toBe(1);
    shown.commands.setTextSelection(start.child(0).nodeSize + 2);
    shown.commands.keyboardShortcut("Backspace");
    const after = shown.state.doc;
    expect(topTypes(shown)).toEqual(["paragraph", "colonFence"]);
    expect(after.child(1).childCount).toBe(0);
    expect(shown.state.selection.$from.parent.textContent).toBe("Plain above.");
    expect(pageEditsSince(start, after)).toEqual([]);
  });

  it("Backspace in the empty line of a named block that is the Page's only block leaves the line", () => {
    const alone = namedPage(["details", ""]);
    alone.blocks[0] = { ...alone.blocks[0]!, children: [] };
    const shown = editing(alone);
    const before = shown.state.doc;
    shown.commands.setTextSelection(2);
    shown.commands.keyboardShortcut("Backspace");
    expect(shown.state.doc.eq(before)).toBe(true);
    shown.commands.insertContent("w");
    expect(topTypes(shown)).toEqual(["colonFence"]);
    expect(shown.state.doc.child(0).textContent).toBe("w");
  });
});

describe("widenedOverLocked", () => {
  it("leaves a range that covers no locked block partly, or lies inside one", () => {
    const page = typing();
    const doc = page.state.doc;
    expect(widenedOverLocked(doc, 1, 3)).toEqual({ from: 1, to: 3 });
    const cell = page.at("1");
    expect(widenedOverLocked(doc, cell - 1, cell)).toEqual({ from: cell - 1, to: cell });
  });
});

describe("letters the browser typed, as the editor reads them", () => {
  /**
   * `text` typed at the editor's cursor as the editor reads it from the page, with the cursor where
   * the browser's selection says it is: `after` the letters, or before them.
   */
  function read(shown: Editor, text: string, after: boolean) {
    const { from, to } = shown.state.selection;
    const typed = () => {
      const transaction = shown.state.tr.insertText(text, from, to);
      return transaction.setSelection(
        TextSelection.create(transaction.doc, after ? from + text.length : from),
      );
    };
    const view = shown.view;
    const taken = view.someProp("handleTextInput", (handle) => handle(view, from, to, text, typed));
    if (taken !== true) view.dispatch(typed());
  }
  const cursorIn = (shown: Editor) => {
    const { $from, empty } = shown.state.selection;
    return { text: $from.parent.textContent, offset: $from.parentOffset, empty };
  };

  it("a letter read with the cursor still before it: the cursor goes after it, and the next letters follow", () => {
    const shown = editing();
    // At the end of the first paragraph, Enter: an empty paragraph takes the cursor.
    shown.commands.setTextSelection(shown.state.doc.child(0).nodeSize - 1);
    shown.commands.splitBlock();
    expect(cursorIn(shown)).toEqual({ text: "", offset: 0, empty: true });
    read(shown, "O", false);
    expect(cursorIn(shown)).toEqual({ text: "O", offset: 1, empty: true });
    read(shown, "ut.", true);
    expect(cursorIn(shown)).toEqual({ text: "Out.", offset: 4, empty: true });
  });

  it("letters typed over a selection: the cursor goes after them", () => {
    const shown = editing();
    shown.commands.setTextSelection({ from: 1, to: 3 });
    const rest = shown.state.doc.child(0).textContent.slice(2);
    read(shown, "Xy", false);
    expect(cursorIn(shown)).toEqual({ text: `Xy${rest}`, offset: 2, empty: true });
  });

  it("while a character is composed, the cursor stays where the input method puts it", () => {
    const shown = editing();
    shown.commands.setTextSelection(1);
    shown.view.dom.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
    expect(shown.view.composing).toBe(true);
    read(shown, "か", false);
    expect(cursorIn(shown).offset).toBe(0);
  });

  it("typedAtCursor leaves a change elsewhere than the cursor, and one with the cursor already after it", () => {
    const shown = editing();
    shown.commands.setTextSelection(1);
    const { state } = shown;
    const elsewhere = state.tr.insertText("x", 3, 3);
    elsewhere.setSelection(TextSelection.create(elsewhere.doc, 3));
    expect(typedAtCursor(state, 3, 3, "x", elsewhere)).toBeNull();
    const after = state.tr.insertText("x", 1, 1);
    expect(typedAtCursor(state, 1, 1, "x", after)).toBeNull();
  });
});
