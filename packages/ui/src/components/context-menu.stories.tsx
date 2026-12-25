import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "./context-menu";

function ContextMenuExample() {
  const [showHidden, setShowHidden] = useState(false);
  return (
    <ContextMenu>
      <ContextMenuTrigger className="text-ui-sm text-muted-foreground rounded-inset grid h-32 w-64 place-items-center border border-dashed">
        Right-click here
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <ContextMenuLabel>Workspace</ContextMenuLabel>
        <ContextMenuItem>
          Open
          <ContextMenuShortcut>⌘O</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem>Open in new tab</ContextMenuItem>
        <ContextMenuCheckboxItem
          checked={showHidden}
          onCheckedChange={(value) => setShowHidden(value === true)}
        >
          Show hidden files
        </ContextMenuCheckboxItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive">Delete</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

const meta = {
  title: "UI/ContextMenu",
  tags: ["autodocs"],
  component: ContextMenuExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "A right-click menu (shadcn ContextMenu, Base UI), styled like the DropdownMenu. It opens where the pointer is, from a long press on touch screens, and from the Menu key or Shift+F10 where the browser sends those as a right-click. Arrow keys move through it, Escape closes it. Nido's `ItemContextMenu` builds on it.",
      },
    },
  },
} satisfies Meta<typeof ContextMenuExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Open: Story = {
  play: async ({ canvasElement }) => {
    const area = within(canvasElement).getByText("Right-click here");
    const box = area.getBoundingClientRect();
    fireEvent.contextMenu(area, { clientX: box.left + 20, clientY: box.top + 20 });
    const menu = await within(document.body).findByRole("menu");
    await waitFor(() => expect(menu).toBeVisible());
    // It opens at the pointer, and looks like the DropdownMenu.
    const opened = menu.getBoundingClientRect();
    await expect(Math.abs(opened.left - (box.left + 20))).toBeLessThanOrEqual(2);
    await expect(getComputedStyle(menu).borderRadius).toBe("22px");
    await expect(
      getComputedStyle(within(menu).getByRole("menuitem", { name: "Open in new tab" }))
        .borderRadius,
    ).toBe("18px");
    await userEvent.keyboard("{ArrowDown}");
    await expect(within(menu).getAllByRole("menuitem")[0]).toHaveFocus();
    // Tab stays in the open menu.
    await userEvent.keyboard("{Tab}");
    await expect(menu).toBeVisible();
    await expect(menu.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
  },
};

/** An item with a menu of its own inside a space with one, as in Contents and the Explorer. */
export const Nested: Story = {
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger className="text-ui-sm text-muted-foreground rounded-inset grid h-40 w-72 place-items-center border border-dashed">
        <ContextMenu>
          <ContextMenuTrigger className="rounded-inset border px-3 py-1">Item</ContextMenuTrigger>
          <ContextMenuContent aria-label="Item menu">
            <ContextMenuItem>Open</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Space menu">
        <ContextMenuItem>Upload files</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    // A long press on the item opens its menu only, not the space's as well.
    within(canvasElement)
      .getByText("Item")
      .dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    const menu = await body.findByRole("menu", { name: "Item menu" }, { timeout: 2000 });
    await waitFor(() => expect(menu).toBeVisible());
    // The space's timer, had it started with the item's, would have run out by now.
    await new Promise((done) => setTimeout(done, 500));
    await expect(body.queryByRole("menu", { name: "Space menu" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull());
  },
};

/** A right-click menu over a text box, as on a Page: after a pick, focus is back in the box. */
function NotesWithMenu() {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <textarea aria-label="Notes" className="rounded-inset h-32 w-64 border p-2" />
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Notes menu">
        <ContextMenuItem>Copy</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

// Runs with animations on (the "motion" test project): keys typed right after a pick, while the
// menu is still fading out, land in the text box it opened from.
export const TypeRightAfterAPick: Story = {
  tags: ["motion"],
  render: () => <NotesWithMenu />,
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    const notes = within(canvasElement).getByRole("textbox", { name: "Notes" });
    await userEvent.click(notes);
    await userEvent.keyboard("a");
    const box = notes.getBoundingClientRect();
    fireEvent.contextMenu(notes, { clientX: box.left + 20, clientY: box.top + 20 });
    const menu = await body.findByRole("menu", { name: "Notes menu" });
    await waitFor(() => expect(menu).toBeVisible());
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy" }));
    await userEvent.keyboard("bc");
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull(), { timeout: 5000 });
    await expect(notes).toHaveValue("abc");
    await expect(notes).toHaveFocus();
  },
};
