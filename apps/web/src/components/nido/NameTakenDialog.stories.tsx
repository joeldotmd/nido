import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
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
          "The question asked when a name is taken, shared by uploads, moves and restoring from the trash: a short title, one line naming what's there, the choices and Cancel. Choices that lose nothing have a soft blue tint, Replace is amber, Cancel is plain and has first focus; Escape is Cancel. On phones it's a bottom sheet, the choices two to a row and Cancel on its own last row.",
      },
    },
  },
  args: {
    title: "File already exists",
    line: "“draft-letter” already exists in `inbox`.",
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
    const dialog = await body().findByRole("dialog", { name: "File already exists" });
    await expect(dialog).toHaveTextContent("“draft-letter” already exists in inbox.");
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
    const sheet = await body().findByRole("dialog", { name: "File already exists" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    await expect(within(sheet).getByRole("button", { name: "Cancel" })).toHaveClass("col-span-2");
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
  args: { title: "Folder already exists", line: "“receipts” already exists in `inbox`." },
  play: async () => {
    const dialog = await body().findByRole("dialog", { name: "Folder already exists" });
    await expect(dialog).toHaveTextContent("“receipts” already exists in inbox.");
  },
};
export const FolderDark: Story = { ...Folder, ...dark };
export const FolderPhone: Story = { ...Folder, ...phone };

/** Restoring a Page whose name is taken. */
export const Page: Story = {
  args: { title: "Page already exists", line: "“old-notes” already exists in `archive`." },
  play: async () => {
    const dialog = await body().findByRole("dialog", { name: "Page already exists" });
    await expect(dialog).toHaveTextContent("“old-notes” already exists in archive.");
  },
};
export const PageDark: Story = { ...Page, ...dark };
export const PagePhone: Story = { ...Page, ...phone };
