import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { demoFolderItems, demoItem, manyDemoFiles } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { expectRowsFollowSize } from "../../../.storybook/rows-follow-size";
import { StoryScroll } from "../../../.storybook/story-scroll";
import { contentsPlaceholders } from "./contents-placeholders";
import { ContentsTable } from "./ContentsTable";
import { MoveActionsContext } from "./move/move-actions";

/** A block above the list that grows by 2,000px when its button is pressed. */
function GrowingBlock() {
  const [grown, setGrown] = useState(false);
  return (
    <div style={{ height: grown ? 2100 : 100 }}>
      <button type="button" onClick={() => setGrown(true)}>
        Grow
      </button>
    </div>
  );
}

const meta = {
  title: "Nido/ContentsTable",
  tags: ["autodocs"],
  component: ContentsTable,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A folder's items as a table with Date modified, Date created, Size and Type, in Core's order. The whole row opens the item; More actions shows its details. Only the rows in view are drawn, so a folder of thousands stays fast. Hidden items shown by Show hidden files are dimmed. Projects leave out Type. While the folder loads, `placeholders` draw rows of the same size.",
      },
      story: { inline: false, height: "32rem" },
    },
  },
  decorators: [withWorkspace],
  args: {
    items: demoFolderItems("resources"),
    scrollRef: { current: null },
    onShowDetails: fn(),
  },
  render: (args) => (
    <StoryScroll>
      {(scrollRef) => (
        <div className="p-8">
          <ContentsTable {...args} scrollRef={scrollRef} />
        </div>
      )}
    </StoryScroll>
  ),
} satisfies Meta<typeof ContentsTable>;

export default meta;
type Story = StoryObj<typeof meta>;

/** While the folder loads: rows of the same size, under the real header row. */
export const Loading: Story = {
  args: { items: undefined, placeholders: contentsPlaceholders(null, "samples", 8) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Placeholders only: nothing to open, and the More actions buttons can't be reached yet.
    await expect(canvas.queryAllByRole("link")).toHaveLength(0);
    await expect(
      canvasElement.querySelectorAll('[data-slot="text-skeleton"]').length,
    ).toBeGreaterThan(0);
    for (const more of canvasElement.querySelectorAll('[aria-label="More actions"]')) {
      await expect(more.closest("[inert]")).not.toBeNull();
    }
  },
};

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", { name: "samples" });
    await expect(link).toHaveAttribute("href", expect.stringContaining("/n/Personal-"));
  },
};

export const HiddenItemsDimmed: Story = {
  args: { items: demoFolderItems(".", { withHidden: true }) },
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole("link", { name: ".archive" }).closest("tr");
    await expect(row).toHaveAttribute("data-hidden");
    await expect(Number(getComputedStyle(row!).opacity)).toBeLessThan(1);
  },
};

export const ProjectsWithoutType: Story = {
  args: {
    items: [demoItem("projects/general-project"), demoItem("projects/software-project")],
    showType: false,
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("columnheader", { name: "Type" })).toBeNull();
  },
};

export const LargeFolder: Story = {
  args: { items: manyDemoFiles(5000) },
  play: async ({ canvasElement }) => {
    // 5,000 items, but only the rows in view and a few either side are drawn.
    const rows = await within(canvasElement).findAllByRole("link", { name: /^note-/ });
    await expect(rows.length).toBeLessThan(100);
  },
};

/**
 * Size changed with the table open, scrolled partway: the space kept for the rows that aren't drawn
 * follows the new row height, so the rows don't jump as they scroll.
 */
export const SizeChangedWhileOpen: Story = {
  args: { items: manyDemoFiles(300) },
  play: async ({ canvasElement, globals }) => {
    await within(canvasElement).findAllByRole("link", { name: /^note-/ });
    const list = canvasElement.querySelector("tbody");
    if (!list) throw new Error("The table has no body.");
    const spacers = () => [...list.children].filter((row) => row.ariaHidden === "true");
    await expectRowsFollowSize({
      list,
      rows: 300,
      drawn: () => list.children.length - spacers().length,
      kept: () => spacers().reduce((sum, row) => sum + row.getBoundingClientRect().height, 0),
      rowLength: "var(--contents-row-height)",
      globals,
    });
  },
};

export const GrowsAbove: Story = {
  args: { items: manyDemoFiles(5000) },
  render: (args) => (
    <StoryScroll>
      {(scrollRef) => (
        <div className="p-8">
          <GrowingBlock />
          <ContentsTable {...args} scrollRef={scrollRef} />
        </div>
      )}
    </StoryScroll>
  ),
  play: async ({ canvasElement }) => {
    // The list measures its offset again when the page above it grows, so its first rows are drawn
    // when its top is scrolled into view.
    const canvas = within(canvasElement);
    const first = { name: "note-0001.txt" };
    await userEvent.click(canvas.getByRole("button", { name: "Grow" }));
    const table = canvas.getByRole("table");
    table.scrollIntoView({ block: "end" });
    await waitFor(() => expect(canvas.queryByRole("link", first)).toBeNull());
    table.scrollIntoView({ block: "start" });
    await expect(await canvas.findByRole("link", first)).toBeVisible();
  },
};

/**
 * A row's More actions, with the same actions as its right-click menu. A folder has nothing to
 * download: Favorite, Share, Copy link, Copy path and Copy full path, then Rename and Move, then
 * History and View details, which shows the row's details.
 */
export const MoreActions: Story = {
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename: fn(), move: fn(), movedHere: () => false }}>
        <Story />
      </MoveActionsContext>
    ),
  ],
  play: async ({ args, canvasElement }) => {
    const more = await within(canvasElement).findByRole("button", {
      name: "More actions for samples",
    });
    await userEvent.click(more);
    const menu = await within(document.body).findByRole("menu");
    const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
      row.getAttribute("role") === "separator" ? "—" : row.textContent,
    );
    await expect(rows).toEqual([
      "Favorite",
      "Share",
      "Copy link",
      "Copy path",
      "Copy full path",
      "—",
      "Rename",
      "Move",
      "—",
      "History",
      "View details",
    ]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "View details" }));
    await expect(args.onShowDetails).toHaveBeenCalledWith(
      expect.objectContaining({ name: "samples" }),
    );
  },
};

/** The open right-click menu's rows in order, a separator as "—". */
function contextMenuRows(menu: HTMLElement) {
  return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
    row.getAttribute("role") === "separator" ? "—" : row.textContent,
  );
}

/**
 * A row's right-click menu, for a folder: Open in new tab on its own, then the item's actions in
 * the order and groups of the Page bar's More actions; a folder has no Download.
 */
export const RightClickActions: Story = {
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename: fn(), move: fn(), movedHere: () => false }}>
        <Story />
      </MoveActionsContext>
    ),
  ],
  play: async ({ canvasElement }) => {
    const link = await within(canvasElement).findByRole("link", { name: "samples" });
    await userEvent.pointer({ keys: "[MouseRight]", target: link });
    const menu = await within(document.body).findByRole("menu", { name: "Actions for samples" });
    await expect(contextMenuRows(menu)).toEqual([
      "Open in new tab",
      "—",
      "Favorite",
      "Share",
      "Copy link",
      "Copy path",
      "Copy full path",
      "—",
      "Rename",
      "Move",
      "—",
      "History",
      "View details",
    ]);
    await expect(within(menu).getByRole("menuitem", { name: "Share" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};
