import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { expect, fireEvent, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { PickedBlocks } from "./block-handle";
import { BlockHandle } from "./BlockHandle";
import { markNotSaved, notSavedMarks } from "./not-saved-marks";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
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
          "The handle in the page's margin beside the block under the pointer, and its menu, on a computer. Each list item has its own handle, a quote has one, and all of them are in one column. A click opens the block's actions and tints the block, or puts a ring around a table, a callout or a divider.",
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
