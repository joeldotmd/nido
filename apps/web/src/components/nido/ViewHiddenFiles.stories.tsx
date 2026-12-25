import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@nido/ui";
import { ViewHiddenFilesItem } from "./ViewHiddenFiles";

/** The row in a menu of its own, as it ends More actions and the empty space's right-click menu. */
function InAMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">Open menu</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <ViewHiddenFilesItem
          CheckboxItem={DropdownMenuCheckboxItem}
          Shortcut={DropdownMenuShortcut}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const meta = {
  title: "Nido/ViewHiddenFiles",
  component: InAMenu,
  tags: ["autodocs"],
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "\"View hidden files\" as a menu row: checked while hidden files show, with its shortcut (Ctrl+H, or ⌘⇧. on a Mac). It ends More actions for the folder Contents shows, and the right-click menu of Contents' and the Explorer's empty space. The choice is kept in this browser.",
      },
    },
  },
  // The choice is kept in this browser: each story starts with hidden files not shown.
  beforeEach: () => {
    localStorage.removeItem("nido.showHidden");
  },
} satisfies Meta<typeof InAMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Unchecked, then checked once chosen. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const open = async () =>
      userEvent.click(await within(canvasElement).findByRole("button", { name: "Open menu" }));
    const row = () =>
      within(document.body).findByRole("menuitemcheckbox", { name: /^View hidden files/ });
    await open();
    await expect(await row()).toHaveAttribute("aria-checked", "false");
    await userEvent.click(await row());
    await open();
    await expect(await row()).toHaveAttribute("aria-checked", "true");
    await userEvent.click(await row());
  },
};
export const Dark: Story = { ...Default, globals: { theme: "dark" } };
