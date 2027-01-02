import { undo } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blocksAt, blocksAtCursor } from "./block-actions";
import { keptPairs, markPairs } from "./kept-pairs";
import { blockCopies } from "./page-copy";
import { pageExtensions } from "./page-schema";
import { FROM_CORE, PageTyping } from "./page-typing";
import { HEADING_ROWS, SLASH_ROWS, type SlashBlockRow } from "./slash-menu-items";
import {
  blockTypeOf,
  calloutAround,
  canTurnInto,
  selectedType,
  turnInto,
  turnSelectionInto,
} from "./turn-into";

const ID = "01900000-0000-7000-8000-00000000000a";
const node = (type: string, attrs: JSONContent["attrs"], ...content: JSONContent[]) => ({
  type,
  attrs,
  content,
});
const text = (words: string): JSONContent[] =>
  words === "" ? [] : [{ type: "text", text: words }];
const p = (words: string, attrs = {}) => node("paragraph", attrs, ...text(words));
const li = (words: string, ...under: JSONContent[]) => node("listItem", {}, p(words), ...under);
const task = (words: string, checked = false) => node("listItem", { checked }, p(words));
const ul = (...items: JSONContent[]) => node("bulletList", { key: "list", blockId: ID }, ...items);
const ol = (...items: JSONContent[]) => node("orderedList", {}, ...items);

const row = (name: string): SlashBlockRow => {
  const found = [...SLASH_ROWS.flat(), ...HEADING_ROWS].find((each) => each.name === name);
  if (found === undefined || !("command" in found)) throw new Error(`No type ${name}`);
  return found;
};

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/** Turn the block that holds `words` into `name`, with the cursor in `cursor` at `offset`. */
function turned(content: JSONContent[], words: string, name: string, cursor = words, offset = 0) {
  const shown = new Editor({
    element: document.createElement("div"),
    extensions: [...pageExtensions(), PageTyping],
    content: { type: "doc", content },
  });
  editor = shown;
  const placeOf = (wanted: string) => {
    let place = -1;
    shown.state.doc.descendants((each, position) => {
      if (place < 0 && each.isTextblock && each.textContent === wanted) place = position;
    });
    return place;
  };
  const at = TextSelection.create(shown.state.doc, placeOf(cursor) + 1 + offset);
  shown.view.dispatch(shown.state.tr.setSelection(at));
  const start = shown.state.doc;
  const done = turnInto(shown, blocksAt(shown.state, placeOf(words))!, row(name));
  const { doc, selection } = shown.state;
  return {
    done,
    start,
    shown,
    markdown: blockCopies(doc, { from: 0, to: doc.content.size }, () => undefined).markdown,
    cursor: `${selection.$from.parent.textContent}@${selection.$from.parentOffset}`,
    ids: doc.children.map((child) => child.attrs.blockId === ID),
  };
}

describe("turnInto", () => {
  it("leaves both blocks of an unresolved edit pair as they are", () => {
    const { shown, start } = turned([p("theirs"), p("mine")], "mine", "Text");
    const mine = blocksAt(shown.state, start.child(0).nodeSize)!;
    shown.registerPlugin(keptPairs({ bringIntoView: () => {} }));
    const pair = markPairs(shown.state.tr, [{ theirs: [0], mine: [mine.from] }]);
    shown.view.dispatch(pair.setMeta(FROM_CORE, true));
    expect(turnInto(shown, mine, row("Quote"))).toBe(false);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it.each([
    ["Bulleted list", "- Pack"],
    ["Numbered list", "1. Pack"],
    ["To-do", "- [ ] Pack"],
    ["Quote", "> Pack"],
    ["Code block", "```\nPack\n```"],
    ["Heading 3", "### Pack"],
    ["Callout", "> [!NOTE]\n> Pack"],
  ])("makes text a %s, with the cursor still in it", (name, markdown) => {
    const made = turned([p("Pack"), p("After")], "Pack", name, "Pack", 2);
    expect(made.markdown).toBe(`${markdown}\n\nAfter`);
    expect(made.cursor).toBe("Pack@2");
  });

  it("puts the cursor in the block when it was elsewhere", () => {
    expect(turned([p("Pack"), p("After")], "Pack", "Quote", "After", 3).cursor).toBe("Pack@0");
  });

  const list = [ul(li("One"), li("Two", ol(li("Under"))), li("Three"))];
  it.each([
    ["Text", "- One\n\nTwo\n\n1. Under\n\n- Three"],
    ["Heading 2", "- One\n\n## Two\n\n1. Under\n\n- Three"],
    ["Code block", "- One\n\n```\nTwo\n```\n\n1. Under\n\n- Three"],
    ["Quote", "- One\n\n> Two\n>\n> 1. Under\n\n- Three"],
    ["Numbered list", "- One\n\n1. Two\n   1. Under\n\n- Three"],
  ])("makes one list item a %s, and keeps what's under it", (name, markdown) => {
    const made = turned(list, "Two", name, "Under", 3);
    expect(made.markdown).toBe(markdown);
    expect(made.cursor).toBe("Under@3");
    // The list's ID stays on its first part.
    expect(made.ids.filter(Boolean)).toHaveLength(1);
    expect(made.ids[0]).toBe(true);
  });

  it("changes an item inside another without moving those around it", () => {
    const nested = [ul(li("One", ol(li("a"), li("b"), li("c"))), li("Two"))];
    expect(turned(nested, "b", "Text").markdown).toBe("- One\n  1. a\n\n  b\n\n  1. c\n- Two");
  });

  it("changes only that item between a bullet and a to-do, and the cursor stays", () => {
    const made = turned([ul(li("One"), li("Two", ol(li("Under"))), li("Three"))], "Two", "To-do");
    expect(made.markdown).toBe("- One\n- [ ] Two\n  1. Under\n- Three");
    expect(made.cursor).toBe("Two@0");
    expect(made.ids).toEqual([true]);
    editor?.destroy();
    const back = turned([ul(task("One", true), task("Two", true))], "Two", "Bulleted list");
    expect(back.markdown).toBe("- [x] One\n- Two");
  });

  it("says what an item is, not what the rest of its list is", () => {
    const mixed = turned([ul(li("One"), task("Two"))], "One", "Bulleted list");
    expect(mixed.done).toBe(false);
    const typeOf = (words: string) => {
      const { state } = mixed.shown;
      let name: string | undefined;
      state.doc.descendants((each, position) => {
        if (each.type.name === "listItem" && each.textContent === words) {
          name = blockTypeOf(state, { from: position, to: position + each.nodeSize })?.name;
        }
      });
      return name;
    };
    expect([typeOf("One"), typeOf("Two")]).toEqual(["Bulleted list", "To-do"]);
  });

  it.each([
    ["One", "1. [ ] One\n2. Two\n   - Under\n3. Three"],
    ["Two", "1. One\n2. [ ] Two\n   - Under\n3. Three"],
    ["Three", "1. One\n2. Two\n   - Under\n3. [ ] Three"],
  ])("keeps item %s numbered when its checkbox is added or removed", (words, markdown) => {
    const items = [li("One"), li("Two", ul(li("Under"))), li("Three")];
    const made = turned([node("orderedList", { blockId: ID }, ...items)], words, "To-do", words, 2);
    expect(made.markdown).toBe(markdown);
    expect(made.cursor).toBe(`${words}@2`);
    expect(made.ids).toEqual([true]);
    const boxed = made.shown.state.doc;
    let at = 0;
    boxed.descendants((each, position) => {
      if (each.type.name === "listItem" && each.firstChild?.textContent === words) at = position;
    });
    const blocks = { from: at, to: at + boxed.nodeAt(at)!.nodeSize };
    expect(blockTypeOf(made.shown.state, blocks)?.name).toBe("To-do");
    expect(turnInto(made.shown, blocks, row("Numbered list"))).toBe(true);
    expect(made.shown.state.doc.eq(made.start)).toBe(true);
    undo(made.shown.state, made.shown.view.dispatch);
    expect(made.shown.state.doc.eq(boxed)).toBe(true);
    undo(made.shown.state, made.shown.view.dispatch);
    expect(made.shown.state.doc.eq(made.start)).toBe(true);
  });

  it("takes a numbered to-do out of its list for a bullet, without its box", () => {
    const made = turned([ol(task("One", true), li("Two"))], "One", "Bulleted list");
    expect(made.markdown).toBe("- One\n\n1. Two");
  });

  it("numbers a bulleted to-do without its box", () => {
    expect(turned([ul(task("One", true))], "One", "Numbered list").markdown).toBe("1. One");
  });

  it("joins the lists of the new type above and below", () => {
    const page = [ol(li("One")), ul(li("Two")), ol(li("Three"))];
    const made = turned(page, "Two", "Numbered list", "Two", 1);
    expect(made.markdown).toBe("1. One\n2. Two\n3. Three");
    expect(made.cursor).toBe("Two@1");
  });

  it.each([
    ["Text", "First.\n\nSecond."],
    ["Bulleted list", "- First.\n\n  Second."],
    ["Heading 1", "# First.\n\nSecond."],
    ["Code block", "```\nFirst.\n```\n\nSecond."],
    ["Callout", "> [!NOTE]\n> First.\n>\n> Second."],
  ])("makes a whole quote a %s, and keeps its ID", (name, markdown) => {
    const quote = node("blockquote", { key: "b0", blockId: ID }, p("First."), p("Second."));
    const made = turned([quote], "First.", name, "Second.", 4);
    expect(made.markdown).toBe(markdown);
    expect(made.cursor).toBe("Second.@4");
    expect(made.ids[0]).toBe(true);
  });

  const code = node("nidoCode", { language: "ts" }, ...text("let a;\nlet b;"));
  const heading = node("heading", { level: 2 }, ...text("Plan"));
  const cells = (type: string, ...words: string[]) =>
    node("tableRow", {}, ...words.map((word) => node(type, {}, p(word))));
  const table = node("table", {}, cells("tableHeader", "A", "B"), cells("tableCell", "1", "2"));

  it.each([
    ["Bulleted list", "- Plan\n\n  ```ts\n  let a;\n  let b;\n  ```"],
    ["Numbered list", "1. Plan\n\n   ```ts\n   let a;\n   let b;\n   ```"],
    ["To-do", "- [ ] Plan\n\n  ```ts\n  let a;\n  let b;\n  ```"],
    ["Text", "Plan\n\n```ts\nlet a;\nlet b;\n```"],
    ["Heading 1", "# Plan\n\n```ts\nlet a;\nlet b;\n```"],
    ["Code block", "```\nPlan\n```\n\n```ts\nlet a;\nlet b;\n```"],
  ])("changes only a quote's first block when it becomes a %s", (name, markdown) => {
    const made = turned([node("blockquote", {}, heading, code)], "Plan", name, "Plan", 2);
    expect(made.markdown).toBe(markdown);
    expect(made.cursor).toBe("Plan@2");
  });

  it.each([
    ["Bulleted list", "- One\n- Two"],
    ["Numbered list", "1. One\n2. Two"],
    ["To-do", "- [ ] One\n- [ ] Two"],
    ["Text", "- One\n- Two"],
  ])("makes a quote that holds only a list a %s of its items", (name, markdown) => {
    const list = node("bulletList", { key: "b0.0" }, li("One"), li("Two"));
    const quote = node("blockquote", { key: "b0", blockId: ID }, list);
    const made = turned([quote], "One", name, "Two", 1);
    expect(made.markdown).toBe(markdown);
    expect(made.cursor).toBe("Two@1");
    expect(made.ids[0]).toBe(true);
  });

  it("gives a list the ID of the quote's first block, which can't stay on its first item", () => {
    const quote = node(
      "blockquote",
      { key: "b0" },
      p("One", { key: "b0.0", blockId: ID }),
      p("Two"),
    );
    const list = turned([quote], "One", "To-do").shown.state.doc.child(0);
    expect(list.attrs).toMatchObject({ key: "b0.0", blockId: ID });
    expect(list.child(0).attrs).toMatchObject({ key: null, blockId: null });
  });

  const inCallout = (block: JSONContent) =>
    node(
      "callout",
      { kind: "tip" },
      node("calloutTitle", {}, ...text("Packing")),
      p("First."),
      block,
      p("Last."),
    );
  it.each([
    ["a heading", heading, "Plan"],
    ["code", node("nidoCode", { language: "ts" }, ...text("Plan")), "Plan"],
    ["text", p("Plan"), "Plan"],
  ])("makes %s in a callout a list without splitting the callout", (_, block, words) => {
    for (const [name, line] of [
      ["Bulleted list", "- Plan"],
      ["Numbered list", "1. Plan"],
      ["To-do", "- [ ] Plan"],
    ] as const) {
      const made = turned([inCallout(block)], words, name, words, 2);
      expect(made.markdown).toBe(`> [!TIP] Packing\n> First.\n>\n> ${line}\n>\n> Last.`);
      expect(made.cursor).toBe("Plan@2");
      expect(undo(made.shown.state, made.shown.view.dispatch)).toBe(true);
      expect(made.shown.state.doc.eq(made.start)).toBe(true);
      made.shown.destroy();
    }
  });

  it.each([
    ["a quote", node("blockquote", {}, p("Quoted"))],
    ["a heading", node("heading", { level: 2 }, ...text("Quoted"))],
  ])("puts an item's whole list in a callout with the cursor in %s inside it", (_, block) => {
    const inner = li("Inner", block);
    for (const cursor of ["Quoted", "Inner", "Two"]) {
      const made = turned([ul(li("One", ul(inner)), li("Two"))], "Inner", "Callout", cursor);
      expect(made.shown.state.doc.childCount).toBe(1);
      const callout = made.shown.state.doc.child(0);
      expect(callout.type.name).toBe("callout");
      expect(callout.child(1).content.eq(made.start.child(0).content)).toBe(true);
      expect(made.cursor).toBe(cursor === "Two" ? "Inner@0" : `${cursor}@0`);
      made.shown.destroy();
    }
  });

  it("keeps a block's ID on its item when it joins the list above", () => {
    const page = [node("bulletList", {}, li("One")), p("Two", { key: "b1", blockId: ID })];
    const list = turned(page, "Two", "Bulleted list").shown.state.doc.child(0);
    expect(list.children.map((item) => item.attrs.blockId)).toEqual([null, ID]);
    editor?.destroy();
    const quote = node("blockquote", { key: "b1", blockId: ID }, p("Two", { key: "b1.0" }));
    const joined = turned([page[0]!, quote], "Two", "Bulleted list").shown.state.doc.child(0);
    expect(joined.children.map((item) => item.attrs.blockId)).toEqual([null, ID]);
  });

  it("keeps a block's ID on the list when it joins one below without an ID", () => {
    const page = [p("One", { key: "b0", blockId: ID }), node("bulletList", {}, li("Two"))];
    expect(turned(page, "One", "Bulleted list").ids).toEqual([true]);
  });

  it("gives the ID of the item that comes first to the list below", () => {
    const second = { ...li("Two"), attrs: { blockId: "id-two" } };
    for (const [listId, name, ids] of [
      [null, "Text", [null, "id-two"]],
      [ID, "Text", [ID, "id-two"]],
      [ID, "Numbered list", [ID, "id-two"]],
    ] as const) {
      const page = [node("bulletList", { blockId: listId }, li("One"), second, li("Three"))];
      const { doc } = turned(page, "One", name).shown.state;
      expect(doc.children.map(({ attrs }) => attrs.blockId)).toEqual(ids);
      expect(doc.child(1).children.map(({ attrs }) => attrs.blockId)).toEqual([null, null]);
      editor?.destroy();
    }
  });

  it("keeps both IDs when text with one joins a list below with one", () => {
    const page = [node("paragraph", { blockId: "id-up" }, ...text("Up")), ul(li("Low"))];
    const joined = turned(page, "Up", "Bulleted list").shown.state.doc.child(0);
    expect([joined, ...joined.children].map(({ attrs }) => attrs.blockId)).toEqual([
      "id-up",
      null,
      ID,
    ]);
  });

  it("keeps the ID of a list below when it joins the one above too", () => {
    const { shown } = turned(
      [node("bulletList", {}, li("One")), p("Two"), ul(li("Three"))],
      "Two",
      "Bulleted list",
    );
    const joined = shown.state.doc.child(0);
    expect(joined.attrs.blockId).toBeNull();
    expect(joined.children.map((item) => item.attrs.blockId)).toEqual([null, null, ID]);
  });

  it("joins a quote made a list with the lists it touches", () => {
    const page = [ul(li("One")), node("blockquote", {}, p("Two")), ul(li("Three"))];
    expect(turned(page, "Two", "Bulleted list").markdown).toBe("- One\n- Two\n- Three");
  });

  it.each([
    ["a table", [table, p("After")], "A"],
    ["code", [code, p("After")], "After"],
    ["a list before other blocks", [node("bulletList", {}, li("One")), p("After")], "One"],
    ["a quote", [node("blockquote", {}, p("Inner")), p("After")], "Inner"],
  ])("leaves out types a quote that starts with %s can't become", (_, content, words) => {
    const quote = node("blockquote", {}, ...content);
    for (const name of ["Bulleted list", "Numbered list", "To-do", "Heading 2", "Code block"]) {
      const { done, start, shown } = turned([quote], words, name);
      expect(canTurnInto(start.child(0), row(name))).toBe(false);
      expect(done).toBe(false);
      expect(shown.state.doc.eq(start)).toBe(true);
      shown.destroy();
    }
    const made = turned([quote], words, "Text");
    expect(made.done).toBe(true);
    expect(made.shown.state.doc.childCount).toBe(2);
    expect(made.shown.state.doc.child(0).eq(made.start.child(0).child(0))).toBe(true);
  });

  it("takes a lone divider out of its quote", () => {
    const { shown } = turned(
      [node("blockquote", {}, { type: "horizontalRule" }), p("x")],
      "x",
      "Quote",
    );
    undo(shown.state, shown.view.dispatch);
    const divider = { from: 0, to: shown.state.doc.child(0).nodeSize };
    expect(turnInto(shown, divider, row("Heading 2"))).toBe(false);
    expect(turnInto(shown, divider, row("Text"))).toBe(true);
    expect(shown.state.doc.child(0).type.name).toBe("horizontalRule");
  });

  it("numbers the items after one taken out from 1, and keeps the ID of a list it joins", () => {
    const numbered = node("orderedList", { start: 4 }, li("One"), li("Two"), li("Three"));
    expect(turned([numbered], "Two", "Text").markdown).toBe("4. One\n\nTwo\n\n1. Three");
    editor?.destroy();
    const joined = turned([p("Pack"), ol(li("Two")), ul(li("Three"))], "Two", "Bulleted list");
    expect(joined.ids).toEqual([false, true]);
  });

  it("makes a quote that starts with a list a callout with all of it", () => {
    const quote = node("blockquote", {}, ul(li("One")), p("Last."));
    expect(turned([quote], "One", "Callout").markdown).toBe("> [!NOTE]\n> - One\n>\n> Last.");
  });

  it("is one undo step, and does nothing for the type it already is", () => {
    const made = turned(list, "Two", "Heading 2");
    expect(undo(made.shown.state, made.shown.view.dispatch)).toBe(true);
    expect(made.shown.state.doc.eq(made.start)).toBe(true);
    editor?.destroy();
    expect(turned(list, "Two", "Bulleted list").done).toBe(false);
  });

  it.each(["Heading 2", "Bulleted list", "Callout"])(
    "undoes %s apart from what was typed right before and after it",
    (name) => {
      const { shown } = turned([p("Pack"), p("After")], "Pack", "Quote", "Pack", 4);
      shown.commands.undo();
      const steps = [shown.state.doc];
      shown.view.dispatch(shown.state.tr.insertText("ed"));
      steps.push(shown.state.doc);
      expect(turnInto(shown, blocksAt(shown.state, 0)!, row(name))).toBe(true);
      steps.push(shown.state.doc);
      shown.view.dispatch(shown.state.tr.insertText(" up"));
      expect(shown.state.doc.textContent).toBe("Packed upAfter");
      for (const step of steps.reverse()) {
        shown.commands.undo();
        expect(shown.state.doc.eq(step)).toBe(true);
      }
    },
  );

  it("returns no type for a divider or a selection of several blocks", () => {
    const { shown } = turned([p("One"), p("Two"), { type: "horizontalRule" }], "One", "Text");
    const { state } = shown;
    expect(blockTypeOf(state, { from: 0, to: 5 })?.name).toBe("Text");
    expect(blockTypeOf(state, { from: 0, to: 10 })).toBeNull();
    expect(blockTypeOf(state, { from: 10, to: 11 })).toBeNull();
  });
});

describe("a callout turned into another type", () => {
  const callout = (title: string, ...body: JSONContent[]) =>
    node(
      "callout",
      { kind: "tip", key: "b0", blockId: ID },
      node("calloutTitle", {}, ...text(title)),
      ...body,
    );
  const packing = () => callout("Before", p("Check."), p("Pack."), ul0(li("Boots"), li("Map")));
  const ul0 = (...items: JSONContent[]) => node("bulletList", { key: "b0.2" }, ...items);

  it.each([
    ["Text", "Before\n\nCheck.\n\nPack.\n\n- Boots\n- Map"],
    ["Heading 2", "## Before\n\nCheck.\n\nPack.\n\n- Boots\n- Map"],
    ["Bulleted list", "- Before\n\n  Check.\n\n  Pack.\n\n  - Boots\n  - Map"],
    ["Numbered list", "1. Before\n\n   Check.\n\n   Pack.\n\n   - Boots\n   - Map"],
    ["To-do", "- [ ] Before\n\n  Check.\n\n  Pack.\n\n  - Boots\n  - Map"],
    ["Quote", "> Before\n>\n> Check.\n>\n> Pack.\n>\n> - Boots\n> - Map"],
  ])("preserves the content, ID, and cursor position when converting to %s", (name, markdown) => {
    const made = turned([packing(), p("After")], "Before", name, "Pack.", 2);
    expect(made.markdown).toBe(`${markdown}\n\nAfter`);
    expect(made.cursor).toBe("Pack.@2");
    expect(made.ids[0]).toBe(true);
    expect(undo(made.shown.state, made.shown.view.dispatch)).toBe(true);
    expect(made.shown.state.doc.eq(made.start)).toBe(true);
  });

  it("uses the first body block when the callout has no title", () => {
    for (const [name, markdown] of [
      ["Heading 2", "## Check.\n\nPack."],
      ["Bulleted list", "- Check.\n\n  Pack."],
      ["Text", "Check.\n\nPack."],
    ] as const) {
      const made = turned([callout("", p("Check."), p("Pack."))], "", name, "Pack.", 3);
      expect(made.markdown).toBe(markdown);
      expect(made.cursor).toBe("Pack.@3");
      editor?.destroy();
    }
    const inTitle = turned([callout("", p("Check."))], "", "Heading 2");
    expect(inTitle.cursor).toBe("Check.@0");
  });

  it("converts the title and body to Markdown in one code block and undoes the change in one step", async () => {
    const now: JSONContent = { type: "text", text: "Now", marks: [{ type: "bold" }] };
    const bold = node("paragraph", {}, now);
    const { shown, start, done } = turned(
      [callout("Before", bold, ul0(li("Boots"), li("Map"))), p("After")],
      "Before",
      "Code block",
    );
    expect(done).toBe(true);
    await vi.waitFor(() => expect(shown.state.doc.child(0).type.name).toBe("nidoCode"));
    const code = shown.state.doc.child(0);
    expect(code.textContent).toBe("Before\n\n**Now**\n\n- Boots\n- Map");
    expect(code.attrs.blockId).toBe(ID);
    expect(shown.state.doc.childCount).toBe(2);
    expect(shown.state.selection.$from.parent).toBe(code);
    expect(undo(shown.state, shown.view.dispatch)).toBe(true);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("skips conversion if the callout changes while the Markdown writer loads", async () => {
    const { shown } = turned([callout("Before", p("Check."))], "Before", "Code block");
    shown.view.dispatch(shown.state.tr.insertText("Not ", 2));
    await import("./page-copy");
    await new Promise((done) => setTimeout(done));
    expect(shown.state.doc.child(0).type.name).toBe("callout");
    expect(shown.state.doc.textContent).toBe("Not BeforeCheck.");
  });

  it("offers conversions based on the title or first body block", () => {
    const offered = (block: JSONContent) => {
      const { shown } = turned([block, p("After")], "After", "Text");
      const made = shown.state.doc.child(0);
      expect(blockTypeOf(shown.state, { from: 0, to: made.nodeSize })?.name).toBe("Callout");
      const names = ["Text", "Heading 2", "Bulleted list", "Quote", "Code block"];
      const can = names.filter((name) => canTurnInto(made, row(name)));
      shown.destroy();
      return can;
    };
    const code = node("nidoCode", {}, ...text("let a;"));
    expect(offered(callout("Title", code))).toHaveLength(5);
    expect(offered(callout("", code, p("Last.")))).toEqual(["Text", "Quote", "Code block"]);
    expect(offered(callout("", ul0(li("One"))))).toEqual([
      "Text",
      "Bulleted list",
      "Quote",
      "Code block",
    ]);
    expect(offered(callout("", p("")))).toHaveLength(5);
  });

  it("turns each item into a to-do when the callout contains only a list", () => {
    const made = turned([callout("", ul0(li("One"), li("Two")))], "", "To-do", "Two", 1);
    expect(made.markdown).toBe("- [ ] One\n- [ ] Two");
    expect(made.cursor).toBe("Two@1");
  });
});

describe("several selected blocks", () => {
  /** A page of `content` with everything from `first` to the end of `last` selected. */
  function selecting(content: JSONContent[], first: string, last: string) {
    const { shown } = turned(content, first, "Quote");
    shown.commands.undo();
    const at = (words: string) => {
      let place = -1;
      shown.state.doc.descendants((each, position) => {
        if (each.isTextblock && each.textContent === words) place = position + 1;
      });
      return place;
    };
    shown.commands.setTextSelection({ from: at(first), to: at(last) + last.length });
    return shown;
  }
  const typesOf = (shown: Editor) =>
    shown.state.doc.children.map((child) => `${child.type.name}:${child.textContent}`);

  it("have the first one's type, and turn into another together", () => {
    const shown = selecting([p("one"), p("two"), p("three")], "one", "two");
    const blocks = blocksAtCursor(shown.state)!;
    expect(blockTypeOf(shown.state, blocks)).toBeNull();
    expect(selectedType(shown.state, blocks)?.id).toBe("text");
    turnSelectionInto(shown, row("Heading 2"));
    expect(typesOf(shown)).toEqual(["heading:one", "heading:two", "paragraph:three"]);
    turnSelectionInto(shown, row("Heading 2"));
    expect(typesOf(shown)).toEqual(["heading:one", "heading:two", "paragraph:three"]);
  });

  it("only the first selected block becomes a callout and one undo restores the page", () => {
    const shown = selecting([p("one"), p("two"), p("three"), p("four")], "one", "three");
    const start = shown.state.doc;
    turnSelectionInto(shown, row("Callout"));
    const { doc } = shown.state;
    expect(doc.childCount).toBe(4);
    expect(doc.child(0).type.name).toBe("callout");
    expect(doc.child(0).textContent).toBe("one");
    for (const index of [1, 2, 3]) expect(doc.child(index).eq(start.child(index))).toBe(true);
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("have no type when the first is a table or a callout, whose text isn't a block", () => {
    const cell = (words: string) => node("tableCell", {}, p(words));
    const table = node(
      "table",
      { editable: true },
      node("tableRow", {}, cell("cell"), cell("two")),
    );
    const callout = node("callout", { kind: "tip" }, node("calloutTitle", {}, ...text("cell")));
    for (const first of [table, callout]) {
      const shown = selecting([p("above"), first, p("below")], "cell", "below");
      expect(selectedType(shown.state, blocksAtCursor(shown.state)!)).toBeNull();
      shown.destroy();
    }
  });

  it("have no type of their own when there's one block", () => {
    const shown = selecting([p("one"), p("two")], "one", "one");
    expect(selectedType(shown.state, blocksAtCursor(shown.state)!)).toBeNull();
  });
});

describe("calloutAround", () => {
  it("finds the callout a block is in, and none for the callout itself", () => {
    const { shown } = turned([p("one"), p("two")], "two", "Callout");
    const callout = shown.state.doc.child(0).nodeSize;
    const inside = blocksAtCursor(shown.state)!;
    const found = calloutAround(shown.state, inside);
    expect(found?.from).toBe(callout);
    expect(shown.state.doc.nodeAt(callout)?.type.name).toBe("callout");
    expect(calloutAround(shown.state, found!)).toBeNull();
  });
});
