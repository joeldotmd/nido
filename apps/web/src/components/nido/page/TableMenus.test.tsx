import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { undo } from "@tiptap/pm/history";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Blocks } from "./block-actions";
import { PickedBlocks } from "./block-handle";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { TableMenus } from "./TableMenus";

const block = (type: string, ...content: JSONContent[]): JSONContent => ({ type, content });
const p = (text: string) => block("paragraph", { type: "text", text });
const table = () =>
  block(
    "table",
    block("tableRow", block("tableHeader", p("Room")), block("tableHeader", p("Boxes"))),
    block("tableRow", block("tableCell", p("Study")), block("tableCell", p("12"))),
  );

const MOVES = ["Move up", "Move down", "Move to…", "Copy", "Duplicate"];

let editor: Editor;
const onMoveTo = vi.fn<(blocks: Blocks) => void>();

function open(content: JSONContent[], { canMoveTo = true } = {}) {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [...pageExtensions(), PageTyping, PickedBlocks],
    content: { type: "doc", content },
  });
  render(<TableMenus editor={editor} onMoveTo={canMoveTo ? onMoveTo : undefined} />);
}

async function rightClick(text: string) {
  const cell = [...editor.view.dom.querySelectorAll("td, th")].find(
    (each) => each.textContent === text,
  )!;
  const at = { button: 2, clientX: 40, clientY: 40 };
  fireEvent.pointerDown(cell, { ...at, pointerType: "mouse" });
  fireEvent.contextMenu(cell, at);
  await screen.findByRole("menu", { name: "Table actions" });
}

const item = (name: string) => screen.getByRole("menuitem", { name });
const labels = () => screen.getAllByRole("menuitem").map((each) => each.textContent);
const dimmed = () => MOVES.filter((name) => item(name).getAttribute("aria-disabled") === "true");

/** Show block order and nesting, using paragraph text and a single label for each table. */
const outline = (node = editor.state.doc): string =>
  node.children
    .map((child) => {
      if (child.type.name === "table") return "table";
      return child.isTextblock ? child.textContent : `${child.type.name}(${outline(child)})`;
    })
    .join(" ");

/** Find the table's current range in the document. */
function tableRange(): Blocks {
  let range: Blocks = { from: -1, to: -1 };
  editor.state.doc.descendants((node, from) => {
    if (node.type.name === "table") range = { from, to: from + node.nodeSize };
  });
  return range;
}

beforeEach(() => {
  onMoveTo.mockClear();
  // Simulate a desktop browser with a mouse.
  vi.stubGlobal("ClipboardItem", class {});
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("fine") || query.includes("hover: hover"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  editor.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("a table's right-click menu", () => {
  it("lists Move up, Move down, Move to…, Copy and Duplicate between Clear contents and Delete", async () => {
    open([p("before"), table(), p("after")]);
    await rightClick("Study");
    expect(labels()).toEqual(["Row", "Column", "Clear contents", ...MOVES, "Delete"]);
    expect(dimmed()).toEqual([]);
  });

  it("omits Move to… when the editor can't open the destination window", async () => {
    open([p("before"), table(), p("after")], { canMoveTo: false });
    await rightClick("Study");
    expect(labels()).not.toContain("Move to…");
    expect(labels()).toContain("Move down");
  });

  it.each([
    ["on the page", [p("before"), table(), p("after")], "table before after"],
    [
      "in a quote",
      [p("before"), block("blockquote", p("said"), table())],
      "before blockquote(table said)",
    ],
    [
      "in a list item",
      [block("bulletList", block("listItem", p("pack"), p("first"), table()))],
      "bulletList(listItem(pack table first))",
    ],
  ])("moves only the table %s and restores it with one undo", async (_, content, moved) => {
    open(content);
    const before = outline();
    await rightClick("Study");
    fireEvent.click(item("Move up"));
    expect(outline()).toBe(moved);
    act(() => void undo(editor.state, editor.view.dispatch));
    expect(outline()).toBe(before);
  });

  it("dims moves that would leave a quote or displace the first paragraph of a list item", async () => {
    open([p("before"), block("blockquote", table()), p("after")]);
    await rightClick("Study");
    expect(dimmed()).toEqual(expect.arrayContaining(["Move up", "Move down"]));
    cleanup();
    editor.destroy();

    // The table can't move above the first paragraph of a list item.
    open([block("bulletList", block("listItem", p("pack"), table(), p("last")))]);
    await rightClick("Study");
    expect(dimmed()).toContain("Move up");
    expect(dimmed()).not.toContain("Move down");
  });

  it("passes the updated table range to Move to… after an edit above the table", async () => {
    open([p("before"), table()]);
    await rightClick("Study");
    act(() => void editor.view.dispatch(editor.state.tr.insertText("just ", 1)));
    fireEvent.click(item("Move to…"));
    expect(onMoveTo).toHaveBeenCalledExactlyOnceWith(tableRange());
  });

  it("enables Move up when a paragraph is inserted above the table while the menu is open", async () => {
    open([table(), p("after")]);
    await rightClick("Study");
    expect(dimmed()).toContain("Move up");
    act(
      () => void editor.view.dispatch(editor.state.tr.insert(0, editor.schema.node("paragraph"))),
    );
    expect(dimmed()).not.toContain("Move up");
  });

  it("closes when the table is removed", async () => {
    open([p("before"), table(), p("after")]);
    await rightClick("Study");
    const { from, to } = tableRange();
    act(() => void editor.view.dispatch(editor.state.tr.delete(from, to)));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});
