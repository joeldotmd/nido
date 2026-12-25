import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, within } from "storybook/test";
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
          "An item's right-click menu. It opens at the pointer, or under the item when the Menu key or Shift+F10 gives no pointer position.",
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
