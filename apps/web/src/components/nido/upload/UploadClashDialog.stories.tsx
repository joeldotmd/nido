import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { UploadClashDialog } from "./UploadClashDialog";

const meta = {
  title: "Nido/Upload/UploadClashDialog",
  tags: ["autodocs"],
  component: UploadClashDialog,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 360 },
      description: {
        component:
          "Asked before an upload sends anything, once for each uploaded name already taken in the folder, in name order: a short title and one line naming what's there. A file, or a folder meeting a file, gets Keep both, Replace, Skip and Cancel; a folder meeting a folder gets Merge first. Merge and Keep both share a soft tint, Replace is amber, and Skip and Cancel are plain. Skip leaves out just that item; Cancel (or Escape) stops the whole upload, and has first focus. While more taken names wait, \"Apply to all N\" makes the same choice for them; Merge is still asked about where it doesn't fit. On phones it's a bottom sheet, the buttons two to a row in the same order.",
      },
    },
  },
  args: {
    question: {
      clash: { name: "report.pdf", existing: "file", keepBothName: "report (2).pdf" },
      kind: "file",
      others: 0,
    },
    onAnswer: fn(),
  },
} satisfies Meta<typeof UploadClashDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
const body = () => within(document.body);
const buttonNames = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole("button")
    .map((button) => button.textContent);

/** One taken file, the last one: no box. */
export const File: Story = {
  play: async ({ args }) => {
    const dialog = await body().findByRole("dialog", { name: "File already exists" });
    await expect(dialog).toHaveTextContent("“report.pdf” already exists here.");
    await expect(buttonNames(dialog)).toEqual(["Keep both", "Replace", "Skip", "Cancel"]);
    await expect(within(dialog).queryByRole("checkbox")).toBeNull();
    // Nothing is replaced by a stray Enter: Cancel has focus first.
    await expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep both" }));
    await expect(args.onAnswer).toHaveBeenCalledWith({ choice: "keep-both", forOthers: false });
  },
};
export const FileDark: Story = { ...File, ...dark };

/** More taken names wait: the box makes the choice for them too. */
export const WithOthers: Story = {
  args: { question: { ...meta.args.question, others: 2 } },
  play: async ({ args }) => {
    const dialog = await body().findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Apply to all 3" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Skip" }));
    await expect(args.onAnswer).toHaveBeenCalledWith({ choice: "skip", forOthers: true });
  },
};
export const WithOthersDark: Story = { ...WithOthers, ...dark };

export const Folder: Story = {
  args: {
    question: {
      clash: { name: "photos", existing: "folder", keepBothName: "photos (2)" },
      kind: "folder",
      others: 0,
    },
  },
  play: async ({ args }) => {
    const dialog = await body().findByRole("dialog", { name: "Folder already exists" });
    await expect(dialog).toHaveTextContent("“photos” already exists here.");
    await expect(buttonNames(dialog)).toEqual(["Merge", "Keep both", "Replace", "Skip", "Cancel"]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Merge" }));
    await expect(args.onAnswer).toHaveBeenCalledWith({ choice: "merge", forOthers: false });
  },
};
export const FolderDark: Story = { ...Folder, ...dark };

/** A file meeting a folder: no Merge, and the title says what's there. */
export const FileOnAFolder: Story = {
  args: {
    question: {
      clash: { name: "photos", existing: "folder", keepBothName: "photos (2)" },
      kind: "file",
      others: 0,
    },
  },
  play: async () => {
    const dialog = await body().findByRole("dialog", { name: "Folder already exists" });
    await expect(buttonNames(dialog)).toEqual(["Keep both", "Replace", "Skip", "Cancel"]);
  },
};

/** Phones: a bottom sheet, two buttons to a row in the same order, then Cancel on its own. */
export const Phone: Story = {
  args: { question: { ...meta.args.question, others: 2 } },
  ...phone,
  play: async () => {
    const sheet = await body().findByRole("dialog", { name: "File already exists" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    await expect(buttonNames(sheet)).toEqual(["Keep both", "Replace", "Skip", "Cancel"]);
    await expect(sheet).toHaveTextContent("Apply to all 3");
    // Cancel has the last row to itself, for files too.
    await expect(within(sheet).getByRole("button", { name: "Cancel" })).toHaveClass("col-span-2");
  },
};
export const PhoneDark: Story = { ...Phone, globals: { ...phone.globals, theme: "dark" } };

/** A folder on phones: Merge first, and Cancel on the bottom row. */
export const PhoneFolder: Story = {
  args: { ...Folder.args },
  ...phone,
  play: async () => {
    const sheet = await body().findByRole("dialog", { name: "Folder already exists" });
    await expect(within(sheet).getByRole("button", { name: "Cancel" })).toHaveClass("col-span-2");
  },
};
export const PhoneFolderDark: Story = {
  ...PhoneFolder,
  globals: { ...phone.globals, theme: "dark" },
};

/** Cancel, and Escape, stop the whole upload. */
export const CancelStopsTheUpload: Story = {
  play: async ({ args }) => {
    await body().findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await expect(args.onAnswer).toHaveBeenCalledWith("cancel");
  },
};
