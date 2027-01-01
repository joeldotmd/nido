import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { expect, fireEvent, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { TableCellView } from "./table-cell-view";
import { TableMenus } from "./TableMenus";

const cellOf = (type: "tableHeader" | "tableCell", text: string, align: string | null) => ({
  type,
  attrs: { align },
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

const rowOf = (type: "tableHeader" | "tableCell", words: string[]) => ({
  type: "tableRow",
  content: words.map((word, index) => cellOf(type, word, index === 2 ? "right" : null)),
});

/** The camping list, with long store names when `wide`, so the table fills the Page's width. */
const contentOf = (wide: boolean): JSONContent => ({
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Camping list" }] },
    {
      type: "table",
      content: [
        rowOf("tableHeader", ["Item", "Store", "Price"]),
        rowOf("tableCell", [
          "Tent",
          wide ? "Outdoor shop on the high street, by the station" : "Outdoor shop",
          "189",
        ]),
        rowOf("tableCell", [
          "Stove",
          wide ? "Online, delivered to the campsite's front desk" : "Online",
          "45",
        ]),
        rowOf("tableCell", [
          "Lamp",
          wide ? "Outdoor shop on the high street, by the station" : "Outdoor shop",
          "22",
        ]),
      ],
    },
    { type: "paragraph", content: [{ type: "text", text: "Pack the night before." }] },
  ],
});

/** A Page with a table; `wide` makes it fill the frame's width, up to its right edge. */
function CampingList({ wide = false }: { wide?: boolean }) {
  const editor = useEditor({
    extensions: [...pageExtensions(), PageTyping, TableCellView],
    content: contentOf(wide),
  });
  return (
    <div
      className={
        wide ? "nido-markdown py-8 ps-12 pe-2" : "nido-markdown mx-auto max-w-xl p-8 ps-12"
      }
    >
      <EditorContent editor={editor} className="nido-page-content" />
      {editor && <TableMenus editor={editor} onMoveTo={() => {}} />}
    </div>
  );
}

const meta = {
  title: "Nido/Page/TableMenus",
  tags: ["autodocs"],
  component: CampingList,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A table's row and column handles and their menus, and the right-click menu on a cell, on desktop. The pointer over a cell shows its row's handle at the table's left and its column's above the table; a click on one opens its actions, and the row's tints the row. The column's menu checks its alignment. Right-click in a cell opens \"Row\" and \"Column\", whose actions open at their side, or in place under them where there's no room, and \"Clear contents\" for the cell or the selected cells. Below are Move up, Move down, Move to…, Copy, Duplicate, and Delete for the whole table.",
      },
      story: { inline: false, height: "34rem" },
    },
  },
} satisfies Meta<typeof CampingList>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };

const cell = (canvas: HTMLElement, text: string) =>
  within(canvas).getByText(text, { exact: true }).closest("td, th")!;
const handle = () => screen.getByRole("button", { name: "Row actions" });
const columnHandle = () => screen.getByRole("button", { name: "Column actions" });

/** The pointer on "Stove": its row's handle and its column's, and no menu. */
export const Hovered: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.hover(cell(canvasElement, "Stove"));
    await waitFor(() => expect(handle()).toBeVisible());
    await expect(columnHandle()).toBeVisible();
    await expect(screen.queryByRole("menu")).toBeNull();
    await expect(getComputedStyle(handle()).backdropFilter).toBe("blur(12px)");
  },
};
export const HoveredDark: Story = { ...Hovered, ...dark };

/** With Surface style set to Solid, nothing shows through the handles. */
export const Solid: Story = {
  globals: { surface: "solid" },
  play: async ({ canvasElement }) => {
    await userEvent.hover(cell(canvasElement, "Stove"));
    // An opaque color has no alpha part.
    await waitFor(() => {
      for (const shown of [handle(), columnHandle()]) {
        expect(getComputedStyle(shown).backgroundColor).not.toMatch(/rgba|\//);
      }
    });
  },
};

/** A click on the handle: the row's actions, the row tinted. */
export const RowMenu: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.hover(cell(canvasElement, "Stove"));
    await userEvent.click(await waitFor(() => handle()));
    const menu = await waitFor(() => screen.getByRole("menu", { name: "Row actions" }));
    await expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Insert row above",
      "Insert row below",
      "Move row up",
      "Move row down",
      "Duplicate row",
      "Clear contents",
      "Delete row",
    ]);
    await waitFor(() =>
      expect(cell(canvasElement, "Stove").parentElement).toHaveClass("nido-picked-row"),
    );
  },
};
export const RowMenuDark: Story = { ...RowMenu, ...dark };

/** A click on the "Price" column's handle: the column's actions, its alignment checked. */
export const ColumnMenu: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.hover(cell(canvasElement, "45"));
    await userEvent.click(await waitFor(() => columnHandle()));
    const menu = await waitFor(() => screen.getByRole("menu", { name: "Column actions" }));
    await expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Insert column left",
      "Insert column right",
      "Move column left",
      "Move column right",
      "Duplicate column",
      "Clear contents",
      "Delete column",
    ]);
    await expect(within(menu).getByRole("menuitemradio", { name: "Align right" })).toBeChecked();
    await expect(within(menu).getByRole("menuitem", { name: "Move column right" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};
export const ColumnMenuDark: Story = { ...ColumnMenu, ...dark };

/** Right-click on the cell saying `text`, near its left edge, or its right edge with `end`. */
const rightClick = async (canvas: HTMLElement, text: string, end = false) => {
  const target = cell(canvas, text);
  const box = target.getBoundingClientRect();
  const clientX = end ? box.right - 8 : box.left + 8;
  const coords = { clientX, clientY: box.top + box.height / 2 };
  await userEvent.pointer({ keys: "[MouseRight]", target, coords });
  return waitFor(() => screen.getByRole("menu", { name: "Table actions" }));
};

/**
 * Right-click the cell containing "Stove" to see Row, Column, and Clear contents, then the actions
 * for the whole table. Delete appears in red, and all the labels line up.
 */
export const RightClick: Story = {
  play: async ({ canvasElement }) => {
    const menu = await rightClick(canvasElement, "Stove");
    await expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Row",
      "Column",
      "Clear contents",
      "Move up",
      "Move down",
      "Move to…",
      "Copy",
      "Duplicate",
      "Delete",
    ]);
    await expect(within(menu).getByRole("menuitem", { name: "Delete" })).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    const starts = within(menu)
      .getAllByRole("menuitem")
      .map((item) => {
        const label = document.createRange();
        label.selectNodeContents(item);
        label.setStartAfter(item.querySelector("svg")!);
        return Math.round(label.getClientRects()[0]!.left);
      });
    await expect(new Set(starts).size).toBe(1);
  },
};
export const RightClickDark: Story = { ...RightClick, ...dark };

/** Delete removes the entire table. */
export const RightClickDeleteTable: Story = {
  tags: ["!autodocs"],
  play: async ({ canvasElement }) => {
    const menu = await rightClick(canvasElement, "Stove");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    await waitFor(() => expect(canvasElement.querySelector("table")).toBeNull());
  },
};

/** "Row" open: the row's actions at its side. */
export const RightClickRowOpen: Story = {
  play: async ({ canvasElement }) => {
    const menu = await rightClick(canvasElement, "Stove");
    await userEvent.hover(within(menu).getByRole("menuitem", { name: "Row" }));
    await waitFor(() => expect(screen.getByRole("menu", { name: "Row" })).toBeVisible());
  },
};
export const RightClickRowOpenDark: Story = { ...RightClickRowOpen, ...dark };

/**
 * A second right-click, on "Lamp", while "Row" is open at the side. The menu moves to "Lamp", even
 * though the browser can give the right-click to the open menu.
 */
export const RightClickAgain: Story = {
  tags: ["!autodocs"],
  play: async ({ canvasElement }) => {
    const first = await rightClick(canvasElement, "Tent");
    const row = within(first).getByRole("menuitem", { name: "Row" });
    await userEvent.hover(row);
    await waitFor(() => expect(screen.getByRole("menu", { name: "Row" })).toBeVisible());
    const lamp = cell(canvasElement, "Lamp");
    const box = lamp.getBoundingClientRect();
    const coords = { clientX: box.left + 8, clientY: box.top + box.height / 2, button: 2 };
    fireEvent.pointerDown(lamp, { ...coords, pointerType: "mouse" });
    fireEvent.contextMenu(row, coords);
    const moved = await waitFor(() => {
      const menu = screen.getByRole("menu", { name: "Table actions" });
      expect(menu.getBoundingClientRect().top).toBeGreaterThan(box.top);
      return menu;
    });
    await userEvent.click(within(moved).getByRole("menuitem", { name: "Clear contents" }));
    await waitFor(() => expect(within(canvasElement).queryByText("Lamp")).toBeNull());
    await expect(within(canvasElement).getByText("Tent")).toBeVisible();
  },
};
/** "Column" open: the column's actions at its side, its alignment checked. */
export const RightClickColumnOpen: Story = {
  play: async ({ canvasElement }) => {
    const menu = await rightClick(canvasElement, "45");
    await userEvent.hover(within(menu).getByRole("menuitem", { name: "Column" }));
    const side = await waitFor(() => screen.getByRole("menu", { name: "Column" }));
    await waitFor(() => expect(side).toBeVisible());
    await expect(within(side).getByRole("menuitemradio", { name: "Align right" })).toBeChecked();
  },
};
export const RightClickColumnOpenDark: Story = { ...RightClickColumnOpen, ...dark };

/** With no room at the side, "Row" opens its actions in place under it. */
export const RightClickRowInPlace: Story = {
  args: { wide: true },
  globals: { viewport: { value: "tablet" } },
  play: async ({ canvasElement }) => {
    const menu = await rightClick(canvasElement, "45", true);
    await userEvent.hover(within(menu).getByRole("menuitem", { name: "Row" }));
    await waitFor(() => expect(within(menu).getByRole("group", { name: "Row" })).toBeVisible());
    await expect(screen.queryByRole("menu", { name: "Row" })).toBeNull();
  },
};
export const RightClickRowInPlaceDark: Story = {
  ...RightClickRowInPlace,
  globals: { ...RightClickRowInPlace.globals, ...dark.globals },
};
