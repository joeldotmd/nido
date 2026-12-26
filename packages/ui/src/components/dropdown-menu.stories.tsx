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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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

/** A menu of `count` items whose button sits `top` down the window, its items in a submenu or not. */
function MenuAt({
  top,
  count,
  submenu = false,
}: {
  top: string;
  count: number;
  submenu?: boolean;
}) {
  const items = Array.from({ length: count }, (_, index) => (
    <DropdownMenuItem key={index}>Item {index + 1}</DropdownMenuItem>
  ));
  return (
    <div className="fixed left-4" style={{ top }}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">Open menu</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-56">
          {submenu ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>{items}</DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            items
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Measures the menu after positioning and the opening animation finish. */
async function placed(menu: HTMLElement) {
  await waitFor(() => expect(getComputedStyle(menu.parentElement ?? menu).opacity).toBe("1"));
  // The positioner is visible before the menu finishes sliding into place, even with
  // reduced motion.
  await Promise.all(menu.getAnimations().map((animation) => animation.finished));
  return menu.getBoundingClientRect();
}

/** Expects End to reach a long menu's last item, scrolled into view inside the menu. */
async function scrollsToItsEnd(menu: HTMLElement, last: string) {
  await expect(menu.scrollHeight).toBeGreaterThan(menu.clientHeight);
  await userEvent.keyboard("{End}");
  const item = within(menu).getByRole("menuitem", { name: last });
  await waitFor(() => expect(item).toHaveFocus());
  const box = menu.getBoundingClientRect();
  const itemBox = item.getBoundingClientRect();
  await expect(itemBox.top).toBeGreaterThanOrEqual(box.top);
  await expect(itemBox.bottom).toBeLessThanOrEqual(box.bottom);
}

async function openMenu(canvasElement: HTMLElement) {
  const trigger = within(canvasElement).getByRole("button", { name: "Open menu" });
  await userEvent.click(trigger);
  const menu = await within(document.body).findByRole("menu");
  return { trigger: trigger.getBoundingClientRect(), menu, box: await placed(menu) };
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

export const OpensWhereItFits: Story = {
  render: () => <MenuAt top="85%" count={6} />,
  play: async ({ canvasElement }) => {
    // Too little room below its button, so it opens above, whole.
    const { trigger, menu, box } = await openMenu(canvasElement);
    await expect(box.bottom).toBeLessThanOrEqual(trigger.top + 1);
    await expect(menu.scrollHeight).toBeLessThanOrEqual(menu.clientHeight);
  },
};

export const LongMenuAboveScrolls: Story = {
  render: () => <MenuAt top="60%" count={40} />,
  play: async ({ canvasElement }) => {
    // It fits on neither side: it opens above, where there's more room, and scrolls inside.
    const { trigger, menu, box } = await openMenu(canvasElement);
    await expect(box.bottom).toBeLessThanOrEqual(trigger.top + 1);
    await expect(box.top).toBeGreaterThanOrEqual(0);
    await scrollsToItsEnd(menu, "Item 40");
  },
};

export const LongMenuBelowScrolls: Story = {
  render: () => <MenuAt top="30%" count={40} />,
  play: async ({ canvasElement }) => {
    // More room below: it stays below and scrolls inside.
    const { trigger, menu, box } = await openMenu(canvasElement);
    await expect(box.top).toBeGreaterThanOrEqual(trigger.bottom - 1);
    await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    await scrollsToItsEnd(menu, "Item 40");
  },
};

export const LongSubmenuScrolls: Story = {
  render: () => <MenuAt top="40%" count={40} submenu />,
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement);
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{ArrowRight}");
    await within(document.body).findByRole("menuitem", { name: "Item 40" });
    const submenu = within(document.body)
      .getAllByRole("menu")
      .find((menu) => within(menu).queryByRole("menuitem", { name: "Item 40" }));
    if (!submenu) throw new Error("The submenu didn't open.");
    const box = await placed(submenu);
    // A submenu too long for the window stays inside it and scrolls.
    await expect(box.top).toBeGreaterThanOrEqual(0);
    await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    await scrollsToItsEnd(submenu, "Item 40");
  },
};
