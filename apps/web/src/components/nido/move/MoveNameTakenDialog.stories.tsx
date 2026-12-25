import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { demoItem } from "../../../../.storybook/demo-items";
import { MoveNameTakenDialog } from "./MoveNameTakenDialog";

const meta = {
  title: "Nido/Move/MoveNameTakenDialog",
  tags: ["autodocs"],
  component: MoveNameTakenDialog,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 320 },
      description: {
        component:
          "The question a move asks when the folder it goes to has an item with the same name, from the Move dialog or any other move in the Web app. It's the shared name-taken question: the title says what kind of item it is, the line names the item and the folder, then Keep both, Replace and Cancel, with Cancel focused. Keep both moves the item to the first free “name (2)”; Replace moves the item that's there to trash first. Renaming into a taken name doesn't ask: it stays refused under the name field.",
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
    const dialog = await body().findByRole("dialog", { name: "File already exists" });
    await expect(dialog).toHaveTextContent("“notes.txt” already exists in resources.");
    await expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Keep both", "Replace", "Cancel"]);
    await expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep both" }));
    await expect(args.onAnswer).toHaveBeenCalledWith("keep-both");
  },
};
export const FileDark: Story = { ...File, ...dark };
export const FilePhone: Story = {
  ...phone,
  play: async () => {
    const sheet = await body().findByRole("dialog", { name: "File already exists" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
  },
};
export const FilePhoneDark: Story = { ...FilePhone, globals: { ...phone.globals, theme: "dark" } };

/** Moving a folder to the Nest's top folder, which has one with the same name. */
export const Folder: Story = {
  args: { question: { key: 2, item: demoItem("resources/samples"), to: "samples" } },
  play: async () => {
    const dialog = await body().findByRole("dialog", { name: "Folder already exists" });
    await expect(dialog).toHaveTextContent("“samples” already exists in the Nest's top folder.");
  },
};
export const FolderDark: Story = { ...Folder, ...dark };

/** Escape is Cancel. */
export const EscapeCancels: Story = {
  play: async ({ args }) => {
    await body().findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await expect(args.onAnswer).toHaveBeenCalledWith(null);
  },
};
