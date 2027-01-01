import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { MoveActionsContext } from "./move/move-actions";
import { DeleteActionsContext } from "./trash/DeleteProvider";
import { TrashActionsContext } from "./trash/MoveToTrashProvider";
import { isMacPlatform } from "./use-show-hidden";

const meta = {
  title: "Nido/ItemActionsMenu",
  tags: ["autodocs"],
  component: ItemActionsMenu,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "An item's More actions menu, on the editor's toolbar and on each Contents card and row. In the one order of an item's actions, in groups over separators: with `barActions` (Contents cards and rows, and the page bar while it's too narrow for its buttons), Favorite, Share and Copy link; then, in a Nest, Copy path and Copy full path, in the same group, which copy the item's path inside the Nest and its full path on disk; then, for pages, Copy page contents and Copy as plain text in their own group; then Rename and Move where items can be moved, and Download for a file when it's given the item; then History and View details, always; last, in red, Move to trash where items can be moved, never for the Nest's top. Share isn't available yet; Favorite, Copy link and History do nothing yet here.",
      },
    },
  },
  decorators: [withWorkspace],
  args: { label: "More actions for sample.pdf", onShowDetails: fn() },
} satisfies Meta<typeof ItemActionsMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The open menu's rows in order, a separator as "—", once it shows. */
async function menuRows() {
  const menu = await within(document.body).findByRole("menu");
  return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
    row.getAttribute("role") === "separator" ? "—" : row.textContent,
  );
}

/** With no item, only History and View details. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    await within(document.body).findByRole("menu");
    await expect(await menuRows()).toEqual(["History", "View details"]);
  },
};

export const ShowDetails: Story = {
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "View details" }),
    );
    await expect(args.onShowDetails).toHaveBeenCalledOnce();
  },
};

/**
 * A file where items can't be moved: Copy path and Copy full path head the menu, and Download
 * saves it through the browser, in a group of its own.
 */
export const Download: Story = {
  args: { item: demoItem("resources/samples/sample.pdf") },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    await within(document.body).findByRole("menu");
    await expect(await menuRows()).toEqual([
      "Copy path",
      "Copy full path",
      "—",
      "Download",
      "—",
      "History",
      "View details",
    ]);
    const download = within(document.body).getByRole("menuitem", { name: "Download" });
    await expect(download).toHaveAttribute("download");
    await expect(download.getAttribute("href")).toContain("download=1");
    await expect(download.getAttribute("href")).toContain("path=resources%2Fsamples%2Fsample.pdf");
  },
};

/** A folder has nothing to download. */
export const FolderHasNoDownload: Story = {
  args: { label: "More actions for samples", item: demoItem("resources/samples") },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for samples" }),
    );
    await within(document.body).findByRole("menuitem", { name: "View details" });
    await expect(within(document.body).queryByRole("menuitem", { name: "Download" })).toBeNull();
  },
};

const rename = fn();
const move = fn();
const pdf = demoItem("resources/samples/sample.pdf");

/**
 * Where items can be moved, Rename turns the item's name into a field where `renamePlace` says.
 * The menu reads Copy path and Copy full path, a separator, Rename, Move and Download, a
 * separator, then History and View details, each with its icon.
 */
export const Rename: Story = {
  args: { item: pdf, renamePlace: "contents" },
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename, move, movedHere: () => false }}>
        <Story />
      </MoveActionsContext>
    ),
  ],
  play: async ({ canvasElement }) => {
    rename.mockClear();
    const button = within(canvasElement).getByRole("button", {
      name: "More actions for sample.pdf",
    });
    await userEvent.click(button);
    const items = await within(document.body).findAllByRole("menuitem");
    await expect(await menuRows()).toEqual([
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
    for (const item of items) await expect(item.querySelector("svg")).not.toBeNull();
    await userEvent.click(await within(document.body).findByRole("menuitem", { name: "Rename" }));
    await expect(rename).toHaveBeenCalledWith(pdf, "contents", button);
  },
};

/** Where items can be moved, Move opens the Move dialog for the item. */
export const Move: Story = {
  ...Rename,
  play: async ({ canvasElement }) => {
    move.mockClear();
    const button = within(canvasElement).getByRole("button", {
      name: "More actions for sample.pdf",
    });
    await userEvent.click(button);
    await userEvent.click(await within(document.body).findByRole("menuitem", { name: "Move" }));
    await expect(move).toHaveBeenCalledWith(pdf, button);
  },
};

/**
 * With `barActions`, as on a Contents card or row or a narrow Page bar: Favorite, Share and Copy
 * link head the menu, in the bar's order, with Copy path and Copy full path after Copy link, then
 * the item's own groups. Share isn't available yet.
 */
export const BarActions: Story = {
  ...Rename,
  args: {
    item: pdf,
    renamePlace: "breadcrumb",
    barActions: true,
    link: () => "/n/demo/resources/samples/sample.pdf",
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    await within(document.body).findByRole("menu");
    await expect(await menuRows()).toEqual([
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
    await expect(within(document.body).getByRole("menuitem", { name: "Share" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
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

/**
 * Copy path copies the item's path inside the Nest, as Details does, and Copy full path its path
 * on disk: the Nest's folder, then that path.
 */
export const CopyPath: Story = {
  ...BarActions,
  beforeEach: fakeClipboard,
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", {
      name: "More actions for sample.pdf",
    });
    await userEvent.click(button);
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "Copy path" }),
    );
    await expect(writeText).toHaveBeenLastCalledWith(pdf.path);
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
    await userEvent.click(button);
    // Left open, for its picture.
    await within(document.body).findByRole("menuitem", { name: "Copy full path" });
  },
};

export const CopyPathDark: Story = {
  ...CopyPath,
  globals: { theme: "dark" },
};

const moveToTrash = fn();
const deleteItem = fn();
const deletes = { deleteItem, deleteItems: fn(), deleteEntry: fn(), emptyTrash: fn() };

/**
 * Where items can be moved, Move to trash and Delete end the menu in a group of their own, in red:
 * Move to trash with the bin, which acts at once, without asking, and Delete with the plain X,
 * which asks first. Each shows its key, except on a phone.
 */
export const MoveToTrash: Story = {
  args: { item: pdf, renamePlace: "contents" },
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename, move, movedHere: () => false }}>
        <TrashActionsContext value={{ moveToTrash }}>
          <DeleteActionsContext value={deletes}>
            <Story />
          </DeleteActionsContext>
        </TrashActionsContext>
      </MoveActionsContext>
    ),
  ],
  play: async ({ canvasElement }) => {
    moveToTrash.mockClear();
    const mac = isMacPlatform();
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    await within(document.body).findByRole("menu");
    await expect(await menuRows()).toEqual([
      "Copy path",
      "Copy full path",
      "—",
      "Rename",
      "Move",
      "Download",
      "—",
      "History",
      "View details",
      "—",
      `Move to trash${mac ? "⌘⌫" : "Delete"}`,
      `Delete${mac ? "⌥⌘⌫" : "Shift+Delete"}`,
    ]);
    const remove = within(document.body).getByRole("menuitem", { name: "Delete" });
    await expect(remove).toHaveAttribute("data-variant", "destructive");
    await expect(remove).toHaveAttribute(
      "aria-keyshortcuts",
      mac ? "Meta+Alt+Backspace" : "Shift+Delete",
    );
    const row = within(document.body).getByRole("menuitem", { name: "Move to trash" });
    await expect(row).toHaveAttribute("data-variant", "destructive");
    await expect(row).toHaveAttribute("aria-keyshortcuts", mac ? "Meta+Backspace" : "Delete");
    await userEvent.click(row);
    await expect(moveToTrash).toHaveBeenCalledWith(pdf);
  },
};

export const MoveToTrashDark: Story = {
  ...MoveToTrash,
  globals: { theme: "dark" },
};

/** A phone shows no keys beside Move to trash and Delete. */
export const MoveToTrashPhone: Story = {
  ...MoveToTrash,
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    const menu = await within(document.body).findByRole("menu");
    const keys = menu.querySelectorAll('[data-slot="dropdown-menu-shortcut"]');
    await expect(keys).toHaveLength(2);
    for (const key of keys) await expect(key).not.toBeVisible();
  },
};

export const MoveToTrashPhoneDark: Story = {
  ...MoveToTrashPhone,
  globals: { viewport: { value: "phone" }, theme: "dark" },
};

/** The Nest's top can't be moved to trash or deleted. */
export const NestTopHasNoMoveToTrash: Story = {
  ...MoveToTrash,
  args: { label: "More actions for Personal", item: demoItem(".") },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for Personal" }),
    );
    await within(document.body).findByRole("menuitem", { name: "View details" });
    await expect(
      within(document.body).queryByRole("menuitem", { name: "Move to trash" }),
    ).toBeNull();
    await expect(within(document.body).queryByRole("menuitem", { name: "Delete" })).toBeNull();
  },
};

/** Delete asks first: picking it hands the item to the question. */
export const Delete: Story = {
  ...MoveToTrash,
  play: async ({ canvasElement }) => {
    deleteItem.mockClear();
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    await userEvent.click(await within(document.body).findByRole("menuitem", { name: "Delete" }));
    // With the menu's button, which gets focus back once the question closes.
    await expect(deleteItem).toHaveBeenCalledWith(
      pdf,
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
  },
};

/** While the menu is open, the key it shows beside Move to trash picks it, as a click does. */
export const MoveToTrashKey: Story = {
  ...MoveToTrash,
  play: async ({ canvasElement }) => {
    moveToTrash.mockClear();
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    const menu = await within(document.body).findByRole("menu");
    // The menu answers its keys once focus is in it.
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard(isMacPlatform() ? "{Meta>}{Backspace}{/Meta}" : "{Delete}");
    await waitFor(() => expect(moveToTrash).toHaveBeenCalledWith(pdf));
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
  },
};

/** While the menu is open, Delete's key asks first, as picking Delete does. */
export const DeleteKey: Story = {
  ...MoveToTrash,
  play: async ({ canvasElement }) => {
    deleteItem.mockClear();
    moveToTrash.mockClear();
    const button = within(canvasElement).getByRole("button", {
      name: "More actions for sample.pdf",
    });
    await userEvent.click(button);
    const menu = await within(document.body).findByRole("menu");
    // The menu answers its keys once focus is in it.
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard(
      isMacPlatform() ? "{Alt>}{Meta>}{Backspace}{/Meta}{/Alt}" : "{Shift>}{Delete}{/Shift}",
    );
    await waitFor(() => expect(deleteItem).toHaveBeenCalledWith(pdf, button));
    await expect(moveToTrash).not.toHaveBeenCalled();
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
  },
};

const note = demoItem("inbox/quick-note.md");

/** What the clipboard got from one pick of `row`, by type. */
async function copiedBy(row: string): Promise<Record<string, string>> {
  const write = spyOn(navigator.clipboard, "write").mockResolvedValue(undefined);
  try {
    await userEvent.click(await within(document.body).findByRole("menuitem", { name: row }));
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    const [items] = write.mock.calls[0] ?? [[]];
    const [item] = items;
    if (!item) throw new Error("Nothing was copied.");
    const texts = item.types.map(async (type) => [type, await (await item.getType(type)).text()]);
    return Object.fromEntries(await Promise.all(texts));
  } finally {
    write.mockRestore();
  }
}

/**
 * A page has Copy page contents and Copy as plain text, a separate group after Copy full path. The
 * first copies the page's formatting, as HTML and as Markdown without its properties; the second,
 * its words only.
 */
export const CopyAPage: Story = {
  args: { label: "More actions for quick-note.md", item: note, barActions: true, link: () => "/n" },
  play: async ({ canvasElement }) => {
    const open = () =>
      userEvent.click(
        within(canvasElement).getByRole("button", { name: "More actions for quick-note.md" }),
      );
    await open();
    await within(document.body).findByRole("menu");
    await expect(await menuRows()).toEqual([
      "Favorite",
      "Share",
      "Copy link",
      "Copy path",
      "Copy full path",
      "—",
      "Copy page contents",
      "Copy as plain text",
      "—",
      "Download",
      "—",
      "History",
      "View details",
    ]);
    const contents = await copiedBy("Copy page contents");
    await expect(contents["text/plain"]).toBe("A note without frontmatter.\n");
    await expect(contents["text/html"]).toContain("<p>A note without frontmatter.</p>");
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
    await open();
    await expect(await copiedBy("Copy as plain text")).toEqual({
      "text/plain": "A note without frontmatter.",
    });
  },
};

/** Anything but a Page has neither. */
export const NoCopyForOtherItems: Story = {
  args: { item: pdf, barActions: true, link: () => "/n" },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "More actions for sample.pdf" }),
    );
    await within(document.body).findByRole("menuitem", { name: "Copy link" });
    await expect(
      within(document.body).queryByRole("menuitem", { name: "Copy page contents" }),
    ).toBeNull();
    await expect(
      within(document.body).queryByRole("menuitem", { name: "Copy as plain text" }),
    ).toBeNull();
  },
};
