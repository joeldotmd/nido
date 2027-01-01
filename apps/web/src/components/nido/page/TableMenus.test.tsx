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

/** The outline of the page, one name for each block and the text of each paragraph. */
const outline = (node = editor.state.doc): string =>
  node.children
    .map((child) => {
      if (child.type.name === "table") return "table";
      return child.isTextblock ? child.textContent : `${child.type.name}(${outline(child)})`;
    })
    .join(" ");

/** The table's range, from its place in the page. */
function tableRange(): Blocks {
  let range: Blocks = { from: -1, to: -1 };
  editor.state.doc.descendants((node, from) => {
    if (node.type.name === "table") range = { from, to: from + node.nodeSize };
  });
  return range;
}

beforeEach(() => {
  onMoveTo.mockClear();
  // A computer: a mouse and no on-screen keyboard.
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
  it("lists the table's moves and copies between Clear contents and Delete", async () => {
    open([p("before"), table(), p("after")]);
    await rightClick("Study");
    expect(labels()).toEqual(["Row", "Column", "Clear contents", ...MOVES, "Delete"]);
    expect(dimmed()).toEqual([]);
  });

  it("leaves out Move to… when the page can't open its window", async () => {
    open([p("before"), table(), p("after")], { canMoveTo: false });
    await rightClick("Study");
    expect(labels()).not.toContain("Move to…");
    expect(labels()).toContain("Move down");
  });

  it.each([
    ["in the page", [p("before"), table(), p("after")], "table before after"],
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
  ])("moves only the table %s, and one undo puts it back", async (_, content, moved) => {
    open(content);
    const before = outline();
    await rightClick("Study");
    fireEvent.click(item("Move up"));
    expect(outline()).toBe(moved);
    act(() => void undo(editor.state, editor.view.dispatch));
    expect(outline()).toBe(before);
  });

  it("dims Move up and Move down where the table has nowhere to go", async () => {
    open([p("before"), block("blockquote", table()), p("after")]);
    await rightClick("Study");
    expect(dimmed()).toEqual(expect.arrayContaining(["Move up", "Move down"]));
    cleanup();
    editor.destroy();

    // The item's own text stays first.
    open([block("bulletList", block("listItem", p("pack"), table(), p("last")))]);
    await rightClick("Study");
    expect(dimmed()).toContain("Move up");
    expect(dimmed()).not.toContain("Move down");
  });

  it("gives Move to… the table's place after the page changes above it", async () => {
    open([p("before"), table()]);
    await rightClick("Study");
    act(() => void editor.view.dispatch(editor.state.tr.insertText("just ", 1)));
    fireEvent.click(item("Move to…"));
    expect(onMoveTo).toHaveBeenCalledExactlyOnceWith(tableRange());
  });

  it("updates the dimmed rows when the page changes while the menu is open", async () => {
    open([table(), p("after")]);
    await rightClick("Study");
    expect(dimmed()).toContain("Move up");
    act(
      () => void editor.view.dispatch(editor.state.tr.insert(0, editor.schema.node("paragraph"))),
    );
    expect(dimmed()).not.toContain("Move up");
  });

  it("closes when its table is gone", async () => {
    open([p("before"), table(), p("after")]);
    await rightClick("Study");
    const { from, to } = tableRange();
    act(() => void editor.view.dispatch(editor.state.tr.delete(from, to)));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});
