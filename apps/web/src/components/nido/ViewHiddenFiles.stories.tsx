import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@nido/ui";
import { ViewHiddenFilesItem } from "./ViewHiddenFiles";
import { resetShowHiddenForTests } from "./use-show-hidden";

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
  // Reset both the stored choice and the in-memory value so each story starts unchecked.
  beforeEach: () => {
    localStorage.removeItem("nido.showHidden");
    resetShowHiddenForTests();
  },
} satisfies Meta<typeof InAMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Unchecked, then checked once chosen. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const open = async () => {
      // The closing menu still matches the query, but its rows no longer accept clicks.
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await userEvent.click(
        await within(canvasElement).findByRole("button", { name: "Open menu" }),
      );
    };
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
