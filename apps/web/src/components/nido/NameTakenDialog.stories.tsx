import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { expectFullRows } from "./expect-full-rows";
import { InlineCodeText } from "./InlineCodeText";
import { NameTakenContent, NameTakenDialog, type NameTakenChoice } from "./NameTakenDialog";

type Choice = "keep-both" | "replace";
const CHOICES: NameTakenChoice<Choice>[] = [
  { id: "keep-both", label: "Keep both", tint: "safe" },
  { id: "replace", label: "Replace", tint: "replace" },
];

function Example({
  title,
  line,
  onChoose,
  onCancel,
}: {
  title: string;
  line: string;
  onChoose(choice: Choice): void;
  onCancel(): void;
}) {
  return (
    <NameTakenDialog open onCancel={onCancel}>
      <NameTakenContent
        title={title}
        line={<InlineCodeText message={line} />}
        choices={CHOICES}
        onChoose={onChoose}
        onCancel={onCancel}
      />
    </NameTakenDialog>
  );
}

const meta = {
  title: "Nido/NameTakenDialog",
  tags: ["autodocs"],
  component: Example,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 320 },
      description: {
        component:
          "Uploads, moves, and restores ask what to do when a name is taken. Cancel has focus. Escape cancels. On phones, the choices appear in a bottom sheet.",
      },
    },
  },
  args: {
    title: "Name already taken",
    line: "An item named “draft-letter” already exists in `inbox`. Replace moves the existing item to trash.",
    onChoose: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof Example>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
const body = () => within(document.body);
const buttonNames = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole("button")
    .map((button) => button.textContent);

export const Default: Story = {
  play: async ({ args }) => {
    const dialog = await body().findByRole("dialog", { name: "Name already taken" });
    await expect(dialog).toHaveTextContent(
      "An item named “draft-letter” already exists in inbox. Replace moves the existing item to trash.",
    );
    await expect(buttonNames(dialog)).toEqual(["Keep both", "Replace", "Cancel"]);
    await expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
    await expect(args.onChoose).toHaveBeenCalledWith("replace");
  },
};
export const DefaultDark: Story = { ...Default, ...dark };

export const Phone: Story = {
  ...phone,
  play: async () => {
    const sheet = await body().findByRole("dialog", { name: "Name already taken" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    await expectFullRows(sheet, [["Keep both", "Replace"], ["Cancel"]]);
  },
};
export const PhoneDark: Story = { ...Phone, globals: { ...phone.globals, theme: "dark" } };

/** Escape is Cancel. */
export const EscapeCancels: Story = {
  play: async ({ args }) => {
    await body().findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await expect(args.onCancel).toHaveBeenCalled();
    await expect(args.onChoose).not.toHaveBeenCalled();
  },
};

/** Restoring a folder whose name is taken. */
export const Folder: Story = {
  args: {
    title: "Name already taken",
    line: "An item named “receipts” already exists in `inbox`. Replace moves the existing item to trash.",
  },
  play: async () => {
    const dialog = await body().findByRole("dialog", { name: "Name already taken" });
    await expect(dialog).toHaveTextContent(
      "An item named “receipts” already exists in inbox. Replace moves the existing item to trash.",
    );
  },
};
export const FolderDark: Story = { ...Folder, ...dark };
export const FolderPhone: Story = { ...Folder, ...phone };

/** Restoring a Page whose name is taken. */
export const Page: Story = {
  args: {
    title: "Name already taken",
    line: "An item named “old-notes” already exists in `archive`. Replace moves the existing item to trash.",
  },
  play: async () => {
    const dialog = await body().findByRole("dialog", { name: "Name already taken" });
    await expect(dialog).toHaveTextContent(
      "An item named “old-notes” already exists in archive. Replace moves the existing item to trash.",
    );
  },
};
export const PageDark: Story = { ...Page, ...dark };
export const PagePhone: Story = { ...Page, ...phone };
