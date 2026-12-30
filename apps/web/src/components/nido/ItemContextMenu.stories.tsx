import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { demoAnswers } from "@/demo/demo-answers";
import { ItemContextMenu } from "./ItemContextMenu";

const meta = {
  title: "Nido/ItemContextMenu",
  component: ItemContextMenu,
  args: {
    label: "Actions for notes",
    onOpenInNewTab: fn(),
    children: (
      <button type="button" className="rounded border px-3 py-1">
        notes
      </button>
    ),
  },
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "An item's right-click menu. It opens at the pointer, or under the item when the Menu key or Shift+F10 gives no pointer position. In a Nest, Copy path and Copy full path follow Copy link: the item's path inside the Nest, and its full path on disk.",
      },
    },
  },
} satisfies Meta<typeof ItemContextMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The open menu's top left corner, to the pixel, once it has finished opening. */
async function menuCorner(canvasElement: HTMLElement) {
  const menu = await within(canvasElement.ownerDocument.body).findByRole("menu", {
    name: "Actions for notes",
  });
  await Promise.all(menu.getAnimations().map((animation) => animation.finished));
  const box = menu.getBoundingClientRect();
  return { x: Math.round(box.left), y: Math.round(box.top) };
}

/** A right click opens it at the pointer, 2px to its right. */
export const OpensAtThePointer: Story = {
  play: async ({ canvasElement }) => {
    const item = within(canvasElement).getByRole("button", { name: "notes" });
    const box = item.getBoundingClientRect();
    const x = Math.round(box.left + 10);
    const y = Math.round(box.top + 5);
    fireEvent.contextMenu(item, { clientX: x, clientY: y });
    await expect(await menuCorner(canvasElement)).toEqual({ x: x + 2, y });
  },
};

/** The Menu key and Shift+F10 reach the page as a right click at (0, 0): it opens under the item. */
export const OpensUnderTheItemFromTheKeyboard: Story = {
  play: async ({ canvasElement }) => {
    const item = within(canvasElement).getByRole("button", { name: "notes" });
    item.focus();
    fireEvent.contextMenu(item, { clientX: 0, clientY: 0 });
    const box = item.getBoundingClientRect();
    await expect(await menuCorner(canvasElement)).toEqual({
      x: Math.round(box.left) + 2,
      y: Math.round(box.bottom),
    });
  },
};

/**
 * “Open in…” appears just below “Open in new tab” and lists all three panels. Phones show one panel
 * at a time, so they omit the submenu.
 */
export const OpenIn: Story = {
  name: "Open in a panel",
  args: { onOpenIn: fn() },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const item = within(canvasElement).getByRole("button", { name: "notes" });
    const openPanels = async () => {
      fireEvent.contextMenu(item, { clientX: 40, clientY: 40 });
      await userEvent.click(await body.findByRole("menuitem", { name: "Open in…" }));
      await body.findByRole("menuitem", { name: "Left panel" });
    };
    await openPanels();
    await expect(body.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
      "Open in new tab",
      "Open in…",
      "Left panel",
      "Main panel",
      "Right panel",
    ]);
    await userEvent.click(body.getByRole("menuitem", { name: "Right panel" }));
    await expect(args.onOpenIn).toHaveBeenCalledWith("right");
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull());
    // Left open, for its picture.
    await openPanels();
  },
};

export const OpenInDark: Story = {
  ...OpenIn,
  name: "Open in a panel, dark",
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

const note = demoItem("inbox/quick-note.md");

/**
 * In a Nest, Copy path and Copy full path come right after Copy link. Copy path copies the path
 * inside the Nest, as Details does; Copy full path adds the Nest's folder on disk before it.
 */
export const CopyPath: Story = {
  decorators: [withWorkspace],
  beforeEach: fakeClipboard,
  args: {
    label: "Actions for quick-note.md",
    item: note,
    link: () => "/n/demo/inbox/quick-note.md",
    children: (
      <button type="button" className="rounded border px-3 py-1">
        quick-note.md
      </button>
    ),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const item = within(canvasElement).getByRole("button", { name: "quick-note.md" });
    const open = () => {
      fireEvent.contextMenu(item, { clientX: 10, clientY: 10 });
      return body.findByRole("menu", { name: "Actions for quick-note.md" });
    };
    const rows = [...(await open()).querySelectorAll('[role="menuitem"]')].map(
      (row) => row.textContent,
    );
    await expect(rows.slice(0, 6)).toEqual([
      "Open in new tab",
      "Favorite",
      "Share",
      "Copy link",
      "Copy path",
      "Copy full path",
    ]);
    await userEvent.click(body.getByRole("menuitem", { name: "Copy full path" }));
    await expect(writeText).toHaveBeenLastCalledWith(
      `${demoAnswers.nest.rootPath}/inbox/quick-note.md`,
    );
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull());
    // Left open, for its picture.
    await open();
  },
};

export const CopyPathDark: Story = {
  ...CopyPath,
  globals: { theme: "dark" },
};

/** On a phone, the same rows show in the menu a long press opens. */
export const CopyPathPhone: Story = {
  ...CopyPath,
  globals: { viewport: { value: "phone" } },
};

export const CopyPathPhoneDark: Story = {
  ...CopyPath,
  globals: { viewport: { value: "phone" }, theme: "dark" },
};
/** Copy page contents and Copy as plain text form a separate group after Copy full path. */
export const CopyAPage: Story = {
  args: { item: demoItem("inbox/quick-note.md"), link: () => "/n" },
  decorators: [withWorkspace],
  play: async ({ canvasElement }) => {
    fireEvent.contextMenu(within(canvasElement).getByRole("button", { name: "notes" }));
    const menu = await within(canvasElement.ownerDocument.body).findByRole("menu");
    const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
      row.getAttribute("role") === "separator" ? "—" : row.textContent,
    );
    await expect(rows.slice(rows.indexOf("Copy link"), rows.indexOf("Copy link") + 6)).toEqual([
      "Copy link",
      "Copy path",
      "Copy full path",
      "—",
      "Copy page contents",
      "Copy as plain text",
    ]);
  },
};
