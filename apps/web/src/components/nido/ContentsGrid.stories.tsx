import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { demoFolderItems, manyDemoFiles } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { expectRowsFollowSize } from "../../../.storybook/rows-follow-size";
import { StoryScroll } from "../../../.storybook/story-scroll";
import { contentsPlaceholders } from "./contents-placeholders";
import { ContentsGrid } from "./ContentsGrid";
import { MoveActionsContext } from "./move/move-actions";

const meta = {
  title: "Nido/ContentsGrid",
  tags: ["autodocs"],
  component: ContentsGrid,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A folder's items as cards in Core's order: the item's icon and name, its size and, for folders, the date modified. The whole card opens the item; More actions shows its details. Only the rows of cards in view are drawn. Hidden items shown by Show hidden files are dimmed. While the folder loads, `placeholders` draw cards of the same size, with their names' lengths.",
      },
      story: { inline: false, height: "32rem" },
    },
  },
  decorators: [withWorkspace],
  args: {
    items: demoFolderItems("resources/samples", { withHidden: true }),
    scrollRef: { current: null },
    onShowDetails: fn(),
  },
  render: (args) => (
    <StoryScroll>
      {(scrollRef) => (
        <div className="p-8">
          <ContentsGrid {...args} scrollRef={scrollRef} />
        </div>
      )}
    </StoryScroll>
  ),
} satisfies Meta<typeof ContentsGrid>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Right-clicking a card offers "Open in new tab"; Ctrl+click, ⌘+click and a middle-click do the same. */
export const RightClickMenu: Story = {
  play: async ({ canvasElement }) => {
    const [card] = await within(canvasElement).findAllByRole("link");
    await userEvent.pointer({ keys: "[MouseRight]", target: card! });
    const item = await within(document.body).findByRole("menuitem", { name: "Open in new tab" });
    await waitFor(() => expect(item).toBeVisible());
    await userEvent.keyboard("{Escape}");
    // Once the menu has closed.
    await waitFor(() => expect(card).toHaveFocus());
  },
};

const rename = fn();

/** Where items can be moved, Rename turns the card's name into a field. */
export const RightClickRename: Story = {
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename, move: fn(), movedHere: () => false }}>
        <Story />
      </MoveActionsContext>
    ),
  ],
  play: async ({ args, canvasElement }) => {
    rename.mockClear();
    const [card] = await within(canvasElement).findAllByRole("link");
    await userEvent.pointer({ keys: "[MouseRight]", target: card! });
    await userEvent.click(await within(document.body).findByRole("menuitem", { name: "Rename" }));
    await expect(rename).toHaveBeenCalledWith(args.items![0], "contents", card);
  },
};

/** While the folder loads: cards of the same size, with placeholders for their names and details. */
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

export const Folders: Story = {
  args: { items: demoFolderItems(".", { withHidden: true }) },
};

export const LargeFolder: Story = {
  args: { items: manyDemoFiles(5000) },
  play: async ({ canvasElement }) => {
    const cards = await within(canvasElement).findAllByRole("link", { name: /^note-/ });
    await expect(cards.length).toBeLessThan(100);
  },
};

/**
 * Size changed with the grid open, scrolled partway: the space kept for the rows that aren't drawn
 * follows the new row height, so the rows don't jump as they scroll.
 */
export const SizeChangedWhileOpen: Story = {
  args: { items: manyDemoFiles(300) },
  play: async ({ canvasElement, globals }) => {
    const [card] = await within(canvasElement).findAllByRole("link", { name: /^note-/ });
    const row = card!.closest(".grid");
    const list = row?.parentElement;
    if (!row || !list) throw new Error("The grid has no rows.");
    const style = getComputedStyle(list);
    await expectRowsFollowSize({
      list,
      rows: Math.ceil(300 / row.children.length),
      drawn: () => list.children.length,
      kept: () => parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
      rowLength: "calc(var(--contents-card-height) + 1rem)",
      globals,
    });
  },
};

/**
 * A card's More actions, with the same actions as its right-click menu: Favorite, Share, Copy
 * link, Copy path and Copy full path, then Rename, Move and Download, then History and View
 * details, which shows the card's details.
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
      name: "More actions for sample.pdf",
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
      "Download",
      "—",
      "History",
      "View details",
    ]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "View details" }));
    await expect(args.onShowDetails).toHaveBeenCalledWith(
      expect.objectContaining({ name: "sample.pdf" }),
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
 * A card's right-click menu, for a file: Open in new tab on its own, then the item's actions in
 * the order and groups of the Page bar's More actions, Favorite, Share and Copy link included.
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
    const link = await within(canvasElement).findByRole("link", { name: "sample.pdf" });
    await userEvent.pointer({ keys: "[MouseRight]", target: link });
    const menu = await within(document.body).findByRole("menu", { name: "Actions for sample.pdf" });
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
      "Download",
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

export const RightClickActionsDark: Story = {
  ...RightClickActions,
  globals: { theme: "dark" },
};

// A clipboard that keeps what's written, so the stories don't depend on the browser's permission.
const writeText = fn((_text: string) => Promise.resolve());

function fakeClipboard() {
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  // The real clipboard is a getter on Navigator's prototype, so removing ours brings it back.
  return () => {
    Reflect.deleteProperty(navigator, "clipboard");
  };
}

/** Copy link in a card's More actions copies the same address as in its right-click menu. */
export const MoreActionsCopyLink: Story = {
  beforeEach: fakeClipboard,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "More actions for sample.pdf" }),
    );
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "Copy link" }),
    );
    await expect(writeText).toHaveBeenCalledOnce();
    const copied = writeText.mock.calls[0]![0];
    // The link the card opens, as a full address.
    const card = await canvas.findByRole("link", { name: "sample.pdf" });
    if (!(card instanceof HTMLAnchorElement)) throw new Error("The card's link isn't an <a>.");
    await expect(copied).toBe(card.href);

    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: card,
    });
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "Copy link" }),
    );
    await expect(writeText).toHaveBeenLastCalledWith(copied);
  },
};
