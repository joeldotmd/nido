import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { expect, fireEvent, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { PickedBlocks } from "./block-handle";
import { BlockHandle } from "./BlockHandle";
import { markNotSaved, notSavedMarks } from "./not-saved-marks";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { SourcePickerHost } from "./SourcePickerHost";
import { TableCellView } from "./table-cell-view";
import { TableMenus } from "./TableMenus";

const p = (words: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text: words }],
});
const li = (...content: JSONContent[]): JSONContent => ({ type: "listItem", content });
const ul = (...content: JSONContent[]): JSONContent => ({ type: "bulletList", content });
const row = (type: "tableHeader" | "tableCell", words: string[]): JSONContent => ({
  type: "tableRow",
  content: words.map((word) => ({ type, content: [p(word)] })),
});

const content: JSONContent = {
  type: "doc",
  content: [
    p("We get the keys on January 15, and the old place has to be empty by the 31st."),
    ul(
      li(p("Order thirty boxes")),
      li(p("Cancel the internet"), ul(li(p("Return the router")))),
      li(p("Read the meters")),
    ),
    { type: "blockquote", content: [p("The ramp is in the back."), p("Under the blankets.")] },
    {
      type: "table",
      content: [
        row("tableHeader", ["Room", "Boxes"]),
        row("tableCell", ["Kitchen", "8"]),
        row("tableCell", ["Study", "12"]),
      ],
    },
    {
      type: "callout",
      attrs: { kind: "tip" },
      content: [
        { type: "calloutTitle", content: [{ type: "text", text: "Books" }] },
        p("Pack them in small boxes."),
      ],
    },
    { type: "horizontalRule" },
    p("The new address goes to the bank first."),
  ],
};

/** A quote that starts with code. */
const quotedCode: JSONContent = {
  type: "doc",
  content: [
    {
      type: "blockquote",
      content: [
        { type: "nidoCode", content: [{ type: "text", text: "boxes = 30" }] },
        p("Enough."),
      ],
    },
  ],
};

/** Show one block of each kind. Set `refused` to mark the first block “Not saved”. */
function MovingPage({
  refused = false,
  shown = content,
}: {
  refused?: boolean;
  shown?: JSONContent;
}) {
  const editor = useEditor({
    extensions: [...pageExtensions(), PageTyping, PickedBlocks, TableCellView],
    content: shown,
    onCreate({ editor: made }) {
      if (!refused) return;
      made.registerPlugin(notSavedMarks());
      const nodes = [made.state.doc.child(0)];
      made.view.dispatch(markNotSaved(made.state, [{ nodes, reason: "changes-other-text" }]));
    },
  });
  return (
    <div className="nido-markdown mx-auto max-w-xl px-10 py-8">
      <EditorContent editor={editor} className="nido-page-content" />
      {editor && <BlockHandle editor={editor} />}
      {editor && <TableMenus editor={editor} />}
      {editor && <SourcePickerHost editor={editor} />}
    </div>
  );
}

const meta = {
  title: "Nido/Page/BlockHandle",
  tags: ["autodocs"],
  component: MovingPage,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The handle in the page's margin beside the block under the pointer, and its menu, on a computer. Each list item has its own handle, a quote has one, and all of them are in one column. A click opens the block's actions and tints the block, or puts a ring around a table, a callout or a divider. Dragging it moves one of the page's own blocks: a copy that looks like the block follows the pointer, the block stays in its place, faded, and a blue line shows where it goes.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
} satisfies Meta<typeof MovingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };

const page = (canvas: HTMLElement) => canvas.querySelector<HTMLElement>(".ProseMirror")!;
const handle = () => screen.getByRole("button", { name: "Block actions" });
const middle = (box: DOMRect) => box.top + box.height / 2;
/** How far the handle is from being level with a line of text. */
const offLevel = (line: Element) =>
  Math.abs(middle(handle().getBoundingClientRect()) - middle(line.getBoundingClientRect()));

/** Moves the mouse over `element`, near its start, or left of it in the page's margin. */
async function point(canvas: HTMLElement, element: Element, inMargin = false) {
  // A block the browser hasn't drawn yet has a placeholder's height (`content-visibility`), so what's
  // below it still moves.
  await waitFor(() => {
    const blocks = [...page(canvas).children];
    const above = blocks.slice(0, blocks.findIndex((block) => block.contains(element)) + 1);
    const drawn = above.every((block) =>
      (block.firstElementChild ?? block).checkVisibility({ contentVisibilityAuto: true }),
    );
    expect(drawn).toBe(true);
  });
  const box = element.getBoundingClientRect();
  const clientX = inMargin ? page(canvas).getBoundingClientRect().left - 10 : box.left + 5;
  const target = inMargin ? page(canvas).parentElement!.parentElement! : element;
  fireEvent.pointerMove(target, {
    pointerType: "mouse",
    clientX,
    clientY: box.top + Math.min(box.height / 2, 12),
  });
  await waitFor(() => expect(handle()).toBeVisible());
}

const rows = async () => {
  const menu = await waitFor(() => screen.getByRole("menu", { name: "Block actions" }));
  return within(menu).getAllByRole("menuitem");
};
const names = async (offered = true) =>
  (await rows())
    .filter((item) => offered || item.getAttribute("aria-disabled") === "true")
    .map((item) => item.textContent);

/** Where each row's label starts, to the nearest pixel. */
const labelStarts = (items: HTMLElement[]) =>
  items.map((item) => {
    const words = document.createTreeWalker(item, NodeFilter.SHOW_TEXT).nextNode()!;
    const label = document.createRange();
    label.selectNodeContents(words);
    return Math.round(label.getBoundingClientRect().left);
  });

/** The handle beside each kind of block: one column in the margin, at each block's first line. */
export const Hovered: Story = {
  play: async ({ canvasElement }) => {
    const text = (words: string) => within(canvasElement).getByText(words);
    const left = page(canvasElement).getBoundingClientRect().left;
    const lines = [
      "Order thirty boxes",
      "Cancel the internet",
      "Return the router",
      "The ramp is in the back.",
      "Pack them in small boxes.",
    ];
    for (const words of lines) {
      for (const inMargin of [false, true]) {
        await point(canvasElement, text(words), inMargin);
        await waitFor(() => {
          const box = handle().getBoundingClientRect();
          expect(Math.abs(middle(box) - middle(text(words).getBoundingClientRect()))).toBeLessThan(
            2,
          );
          expect(box.right).toBe(left - 3);
        });
      }
    }
    // Both lines of the quote share one handle.
    await point(canvasElement, text("Under the blankets."));
    await waitFor(() => {
      const first = text("The ramp is in the back.").getBoundingClientRect();
      expect(Math.abs(middle(handle().getBoundingClientRect()) - middle(first))).toBeLessThan(2);
    });
    await expect(screen.queryByRole("menu")).toBeNull();
    await point(canvasElement, text("Cancel the internet"));
  },
};
export const HoveredDark: Story = { ...Hovered, ...dark };

/** The table handle sits above the corner, clear of the row and column handles. */
export const Table: Story = {
  play: async ({ canvasElement }) => {
    const cell = within(canvasElement).getByText("Room");
    await point(canvasElement, cell);
    await waitFor(() => {
      const box = handle().getBoundingClientRect();
      const table = cell.closest("table")!.getBoundingClientRect();
      expect(box.bottom).toBeLessThanOrEqual(table.top);
      for (const name of ["Row actions", "Column actions"]) {
        const other = screen.getByRole("button", { name }).getBoundingClientRect();
        expect(box.bottom <= other.top || box.right <= other.left).toBe(true);
      }
    });
    await userEvent.click(handle());
    await expect(await names()).toEqual(["Move up", "Move down", "Copy", "Duplicate", "Delete"]);
    await expect(cell.closest("table")).toHaveClass("nido-picked-block");
  },
};

/** The page's first block: it can't move up. */
export const Menu: Story = {
  play: async ({ canvasElement }) => {
    const first = within(canvasElement).getByText(/We get the keys/);
    await point(canvasElement, first);
    await userEvent.click(handle());
    await expect(await names()).toEqual([
      "Turn into",
      "Move up",
      "Move down",
      "Copy",
      "Duplicate",
      "Delete",
    ]);
    await expect(await names(false)).toEqual(["Move up"]);
    const starts = labelStarts(await rows());
    await expect(starts).toEqual(starts.map(() => starts[1]));
    await expect(first).toHaveClass("nido-picked-block");
  },
};
export const MenuDark: Story = { ...Menu, ...dark };

/** The menu acts on one item within its list. */
export const ItemMenu: Story = {
  play: async ({ canvasElement }) => {
    const item = within(canvasElement).getByText("Read the meters");
    await point(canvasElement, item);
    await waitFor(() => expect(offLevel(item)).toBeLessThan(2));
    await userEvent.click(handle());
    await waitFor(() => expect(item.closest("li")).toHaveClass("nido-picked-block"));
    await expect(await names(false)).toEqual(["Move down"]);
  },
};

/** Opens "Turn into" in the menu of the block at `element`, and returns its types. */
async function openTypes(canvas: HTMLElement, element: Element) {
  await point(canvas, element);
  await userEvent.click(handle());
  const turn = (await rows()).find((item) => item.textContent === "Turn into")!;
  await userEvent.click(turn);
  return within(await waitFor(() => screen.getByRole("menu", { name: "Turn into" })));
}

/** Turn into shows a check beside the current block type. */
export const TurnInto: Story = {
  play: async ({ canvasElement }) => {
    const types = await openTypes(
      canvasElement,
      within(canvasElement).getByText("Cancel the internet"),
    );
    await expect(types.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      "Text",
      "Bulleted list",
      "Numbered list",
      "To-do",
      "Quote",
      "Code block",
      "Callout",
    ]);
    await expect(types.getByRole("menuitemradio", { checked: true })).toHaveTextContent(
      "Bulleted list",
    );
    const headings = types.getByRole("menuitem", { name: "Headings" });
    await waitFor(() => expect(headings).toBeVisible());
    const starts = labelStarts([headings, ...types.getAllByRole("menuitemradio")]);
    await expect(starts).toEqual(starts.map(() => starts[1]));
  },
};
export const TurnIntoDark: Story = { ...TurnInto, ...dark };

/** Code can't become a list item or a heading, so a quote that starts with it leaves those out. */
export const TurnIntoFromQuotedCode: Story = {
  args: { shown: quotedCode },
  play: async ({ canvasElement }) => {
    const types = await openTypes(canvasElement, within(canvasElement).getByText("Enough."));
    await expect(types.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      "Text",
      "Quote",
      "Callout",
    ]);
    await expect(types.queryByRole("menuitem", { name: "Headings" })).toBeNull();
  },
};

/** A block inside a callout can't become another callout. */
export const TurnIntoInCallout: Story = {
  play: async ({ canvasElement }) => {
    const line = within(canvasElement).getByText("Pack them in small boxes.");
    const types = await openTypes(canvasElement, line);
    await expect(types.queryByRole("menuitemradio", { name: "Callout" })).toBeNull();
    await userEvent.click(types.getByRole("menuitemradio", { name: "Quote" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await expect(
      within(canvasElement).getByText("Pack them in small boxes.").closest("blockquote"),
    ).not.toBeNull();
    await waitFor(() => expect(page(canvasElement)).toHaveFocus());
  },
};

/** Turn into lists the available types and marks Callout as the current type. */
export const CalloutMenu: Story = {
  play: async ({ canvasElement }) => {
    const callout = canvasElement.querySelector(".nido-callout")!;
    const types = await openTypes(canvasElement, callout.querySelector(".nido-callout-kind")!);
    await expect(types.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      "Text",
      "Bulleted list",
      "Numbered list",
      "To-do",
      "Quote",
      "Code block",
      "Callout",
    ]);
    await expect(types.getByRole("menuitemradio", { checked: true })).toHaveTextContent("Callout");
    await expect(callout).toHaveClass("nido-picked-block");
  },
};
export const CalloutMenuDark: Story = { ...CalloutMenu, ...dark };

/** At this width, the handle leaves room for the “Not saved” marker. */
export const NotSaved: Story = {
  args: { refused: true },
  play: async ({ canvasElement }) => {
    await point(canvasElement, within(canvasElement).getByText(/We get the keys/));
    await waitFor(() =>
      expect(handle().getBoundingClientRect().right).toBe(
        page(canvasElement).getBoundingClientRect().left - 17,
      ),
    );
  },
};

/** Delete removes the block, closes the menu, and returns focus to the page. */
export const Deletes: Story = {
  play: async ({ canvasElement }) => {
    await point(canvasElement, within(canvasElement).getByText("Return the router"));
    await userEvent.click(handle());
    const remove = (await rows()).find((item) => item.textContent === "Delete")!;
    await userEvent.click(remove);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await expect(within(canvasElement).queryByText("Return the router")).toBeNull();
    await waitFor(() => expect(page(canvasElement)).toHaveFocus());
  },
};

const copy = () => document.querySelector<HTMLElement>("[data-nido-dragged-copy]");
const line = () => document.querySelector<HTMLElement>("[data-nido-drop-line]");
const mouse = { pointerId: 1, pointerType: "mouse", button: 0 };

/** Presses the handle of the block with `element` and moves the mouse to the middle of `over`. */
async function drag(canvas: HTMLElement, element: Element, over: Element) {
  await point(canvas, element);
  // Wait for the handle to appear beside the block we're about to drag. It can stay beside the
  // previous block for one frame. For a callout or table, look above the title or corner.
  const block = element.closest("table") ?? element;
  const top = (each: Element) => each.getBoundingClientRect().top;
  await waitFor(() => expect(Math.abs(top(handle()) - top(block))).toBeLessThan(30));
  const box = handle().getBoundingClientRect();
  const from = { clientX: box.left + 9, clientY: middle(box) };
  fireEvent.pointerDown(handle(), { ...mouse, ...from });
  // A little above the middle, so it's the place before that block.
  const target = over.getBoundingClientRect();
  const to = { clientX: from.clientX + 12, clientY: middle(target) - 4 };
  fireEvent.pointerMove(handle(), { ...mouse, ...to });
  return { from, to };
}

/** Each element's place in the block, and how it's drawn. */
const look = (block: Element) => {
  const { left, top } = block.getBoundingClientRect();
  return [block, ...block.querySelectorAll("*")].map((element) => {
    const box = element.getBoundingClientRect();
    const arrow = getComputedStyle(element, "::after").maskImage;
    const { color, font, backgroundColor, borderColor } = getComputedStyle(element);
    const place = [box.left - left, box.top - top, box.width, box.height].map(Math.round);
    return { place, color, font, backgroundColor, borderColor, arrow };
  });
};

/** The drop line stays above the text in the preview. */
const expectCopyBelowLine = () =>
  waitFor(() =>
    expect(copy()!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      line()!.getBoundingClientRect().bottom - 0.5,
    ),
  );

/** Drag a single line of text close to the drop line. The preview should stay below it. */
export const CopyClearOfLine: Story = {
  play: async ({ canvasElement }) => {
    const text = (words: string | RegExp) => within(canvasElement).getByText(words);
    const last = text("The new address goes to the bank first.");
    const { to } = await drag(canvasElement, text("The ramp is in the back."), last);
    await waitFor(() => expect(line()).toBeVisible());
    const at = middle(line()!.getBoundingClientRect());
    for (const clientY of [at - 8, at, at + 8]) {
      fireEvent.pointerMove(handle(), { ...mouse, clientX: to.clientX, clientY });
      await new Promise((resolve) => setTimeout(resolve, 100));
      await expectCopyBelowLine();
    }
  },
};

/** A table over the list: its copy covers the text, and the line is above the copy. */
export const Dragging: Story = {
  play: async ({ canvasElement }) => {
    const cell = within(canvasElement).getByText("Room");
    const list = page(canvasElement).querySelector("ul")!;
    await drag(canvasElement, cell, list);
    await waitFor(() => expect(line()).toBeVisible());
    const table = cell.closest("table")!;
    await waitFor(() => expect(getComputedStyle(table).opacity).toBe("0.3"));
    await expect(getComputedStyle(copy()!).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    const [above, below] = [list.previousElementSibling!, list];
    const at = middle(line()!.getBoundingClientRect());
    await expect(at).toBeGreaterThan(above.getBoundingClientRect().bottom);
    await expect(at).toBeLessThan(below.getBoundingClientRect().top);
    await expect(Number(getComputedStyle(line()!).zIndex)).toBeGreaterThan(
      Number(getComputedStyle(copy()!).zIndex),
    );
    await expectCopyBelowLine();
  },
};
export const DraggingDark: Story = { ...Dragging, ...dark };

/** The copy of each kind of block looks as the block does. Escape puts everything back. */
export const DraggedCopy: Story = {
  play: async ({ canvasElement }) => {
    const text = (words: string | RegExp) => within(canvasElement).getByText(words);
    const before = page(canvasElement).textContent;
    const blocks = [/We get the keys/, "The ramp is in the back.", "Room", "Books"].map(text);
    for (const element of blocks) {
      const block = [...page(canvasElement).children].find((each) => each.contains(element))!;
      await point(canvasElement, element);
      // At the original position, no drop line shifts the preview.
      const { from, to } = await drag(canvasElement, element, element);
      await waitFor(() => expect(copy()).not.toBeNull());
      const shown = copy()!.querySelector(".ProseMirror")!.firstElementChild!;
      // Either one can still be drawing.
      await waitFor(() => expect(look(shown)).toEqual(look(block)));
      const [one, other] = [block.getBoundingClientRect(), shown.getBoundingClientRect()];
      await expect(Math.round(other.left - one.left)).toBe(to.clientX - from.clientX);
      await expect(Math.round(other.top - one.top)).toBe(Math.round(to.clientY - from.clientY));
      fireEvent.keyDown(document.body, { key: "Escape" });
      fireEvent.pointerUp(handle(), { ...mouse, ...to });
      await waitFor(() => expect(copy()).toBeNull());
      await expect(line()).toBeNull();
      await expect(canvasElement.querySelector(".nido-dragged-block")).toBeNull();
    }
    await expect(page(canvasElement).textContent).toBe(before);
  },
};

/**
 * Dragging a list item does nothing. Dragging a block over its original position shows no drop line.
 */
export const NothingToDrop: Story = {
  play: async ({ canvasElement }) => {
    const text = (words: string | RegExp) => within(canvasElement).getByText(words);
    const last = text("The new address goes to the bank first.");
    const { to } = await drag(canvasElement, text("Read the meters"), last);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(copy()).toBeNull();
    // Moving the pointer over a draggable block mustn't start a drag on that block.
    fireEvent.pointerMove(last, { ...mouse, ...to });
    await waitFor(() => expect(offLevel(last)).toBeLessThan(5));
    fireEvent.pointerMove(last, { ...mouse, ...to });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(copy()).toBeNull();
    fireEvent.pointerUp(handle(), { ...mouse, ...to });
    await drag(canvasElement, text(/We get the keys/), page(canvasElement).querySelector("ul")!);
    await waitFor(() => expect(copy()).not.toBeNull());
    await expect(line()).toBeNull();
  },
};

/** A drag that starts while the menu is still closing goes on when the menu has closed. */
export const DragWhileMenuCloses: Story = {
  tags: ["motion"],
  play: async ({ canvasElement }) => {
    const text = (words: string | RegExp) => within(canvasElement).getByText(words);
    const first = text(/We get the keys/);
    const last = text("The new address goes to the bank first.");
    await point(canvasElement, first);
    await userEvent.click(handle());
    await rows();
    const box = handle().getBoundingClientRect();
    const from = { clientX: box.left + 9, clientY: middle(box) };
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(handle()).toHaveAttribute("aria-expanded", "false"));
    await expect(screen.queryByRole("menu")).not.toBeNull();
    fireEvent.pointerDown(handle(), { ...mouse, ...from });
    fireEvent.pointerMove(handle(), { ...mouse, ...from, clientY: from.clientY + 20 });
    await waitFor(() => expect(copy()).not.toBeNull());
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const over = last.getBoundingClientRect();
    const to = { clientX: over.left + 5, clientY: middle(over) };
    fireEvent.pointerMove(last, { ...mouse, ...to });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(copy()).not.toBeNull();
    await expect(offLevel(last)).toBeGreaterThan(100);
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.pointerUp(handle(), { ...mouse, ...to });
    await waitFor(() => expect(copy()).toBeNull());
  },
};
