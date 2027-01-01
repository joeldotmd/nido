import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { demoItem } from "../../../../.storybook/demo-items";
import { withWorkspace } from "../../../../.storybook/story-router";
import { MoveNameTakenDialog } from "./MoveNameTakenDialog";

const meta = {
  title: "Nido/Move/MoveNameTakenDialog",
  tags: ["autodocs"],
  component: MoveNameTakenDialog,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 320 },
      description: {
        component:
          "Move asks what to do when a name is taken. Keep both adds a number. Replace moves the existing item to trash. Cancel has focus. Rename shows the conflict under the field instead.",
      },
    },
  },
  args: {
    question: { key: 1, item: demoItem("resources/samples/notes.txt"), to: "resources/notes.txt" },
    onAnswer: fn(),
  },
} satisfies Meta<typeof MoveNameTakenDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
const body = () => within(document.body);

/** Moving notes.txt up to `resources`, which has a notes.txt. */
export const File: Story = {
  play: async ({ args }) => {
    const dialog = await body().findByRole("dialog", { name: "Name already taken" });
    await expect(dialog).toHaveTextContent(
      "An item named “notes.txt” already exists in resources. Replace moves the existing item to trash.",
    );
    await expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Keep both", "Replace", "Cancel"]);
    await expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep both" }));
    await expect(args.onAnswer).toHaveBeenCalledWith("keep-both", false);
  },
};
export const FileDark: Story = { ...File, ...dark };
export const FilePhone: Story = {
  ...phone,
  play: async () => {
    const sheet = await body().findByRole("dialog", { name: "Name already taken" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
  },
};
export const FilePhoneDark: Story = { ...FilePhone, globals: { ...phone.globals, theme: "dark" } };

/** Moving a folder to the Nest's top folder, which has one with the same name. */
export const Folder: Story = {
  args: { question: { key: 2, item: demoItem("resources/samples"), to: "samples" } },
  play: async () => {
    const dialog = await body().findByRole("dialog", { name: "Name already taken" });
    await expect(dialog).toHaveTextContent(
      "An item named “samples” already exists in Personal. Replace moves the existing item to trash.",
    );
  },
};
export const FolderDark: Story = { ...Folder, ...dark };

/** Escape is Cancel. */
export const EscapeCancels: Story = {
  play: async ({ args }) => {
    await body().findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await expect(args.onAnswer).toHaveBeenCalledWith(null, false);
  },
};
