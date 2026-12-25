import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "./dropdown-menu";

function DropdownExample() {
  const [showHidden, setShowHidden] = useState(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">Open menu</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56">
        <DropdownMenuLabel>Workspace</DropdownMenuLabel>
        <DropdownMenuItem>
          Open
          <DropdownMenuShortcut>⌘O</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem>Duplicate</DropdownMenuItem>
        <DropdownMenuCheckboxItem
          checked={showHidden}
          onCheckedChange={(value) => setShowHidden(value === true)}
        >
          Show hidden files
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const meta = {
  title: "UI/DropdownMenu",
  tags: ["autodocs"],
  component: DropdownExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Base UI actions menu for contextual actions and checkbox preferences. Use a semantic trigger; keyboard and focus management come from Base UI. Mark destructive items with the destructive variant.",
      },
    },
  },
} satisfies Meta<typeof DropdownExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const KeyboardOpen: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", { name: "Open menu" });
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await within(document.body).findByRole("menuitemcheckbox", { name: "Show hidden files" }),
    ).toHaveAttribute("aria-checked", "false");
    const menu = within(document.body).getByRole("menu");
    const openItem = within(menu).getByRole("menuitem", { name: /Open/ });
    await expect(getComputedStyle(menu).borderRadius).toBe("22px");
    await expect(getComputedStyle(openItem).borderRadius).toBe("18px");
    // Tab and Shift+Tab stay in the open menu; Escape closes it and gives focus back.
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Tab}");
    await expect(menu).toBeVisible();
    await expect(menu.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect(menu).toBeVisible();
    await expect(menu.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  },
};

/** A menu that puts focus in a text box once an action is chosen, as a table's menus do. */
function MenuThenNotes() {
  const notes = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      <textarea ref={notes} aria-label="Notes" className="rounded-inset h-24 w-64 border p-2" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">Open menu</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            notes.current?.focus();
          }}
        >
          <DropdownMenuItem>Add row</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// Runs with animations on (the "motion" test project): keys typed right after a pick, while the
// menu is still fading out, land where focus goes back to.
export const TypeRightAfterAPick: Story = {
  tags: ["motion"],
  render: () => <MenuThenNotes />,
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Open menu" }));
    const menu = await body.findByRole("menu");
    await waitFor(() => expect(menu).toBeVisible());
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Add row" }));
    await userEvent.keyboard("abc");
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull(), { timeout: 5000 });
    const notes = canvas.getByRole("textbox", { name: "Notes" });
    await expect(notes).toHaveValue("abc");
    await expect(notes).toHaveFocus();
  },
};

// The same with the keyboard: Enter picks, and focus is back on the trigger at once.
export const FocusBackRightAfterAPick: Story = {
  tags: ["motion"],
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    const trigger = within(canvasElement).getByRole("button", { name: "Open menu" });
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    const menu = await body.findByRole("menu");
    await waitFor(() => expect(menu).toBeVisible());
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(trigger).toHaveFocus();
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull(), { timeout: 5000 });
    await expect(trigger).toHaveFocus();
  },
};
