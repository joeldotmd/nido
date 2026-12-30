import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { expectFullRows } from "../expect-full-rows";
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
          "Before the upload starts, the dialog asks what to do with each name that’s already taken, in name order. Keep both, Replace, Skip, and Cancel are always available. Merge comes first when both items are folders. Skip leaves out one item. Cancel has focus at first, and pressing Escape also cancels the whole upload. Choose “Apply to all 3 when possible” to repeat a choice for the remaining items. If the choice doesn’t fit, the dialog asks again. On a phone, the choices appear in a bottom sheet with two buttons per row.",
      },
    },
  },
  args: {
    question: {
      clash: { name: "report.pdf", existing: "file", keepBothName: "report (2).pdf" },
      kind: "file",
      folder: "`docs`",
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
    await expect(dialog).toHaveTextContent(
      "A file named “report.pdf” already exists in docs. Replace moves the existing item to trash.",
    );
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
    const forOthers = within(dialog).getByRole("checkbox", {
      name: "Apply to all 3 when possible",
    });
    const skip = within(dialog).getByRole("button", { name: "Skip" });
    await expect(forOthers.getBoundingClientRect().bottom).toBeLessThan(
      skip.getBoundingClientRect().top,
    );
    await userEvent.click(forOthers);
    await userEvent.click(skip);
    await expect(args.onAnswer).toHaveBeenCalledWith({ choice: "skip", forOthers: true });
  },
};
export const WithOthersDark: Story = { ...WithOthers, ...dark };

export const Folder: Story = {
  args: {
    question: {
      clash: { name: "photos", existing: "folder", keepBothName: "photos (2)" },
      kind: "folder",
      folder: "`docs`",
      others: 0,
    },
  },
  play: async ({ args }) => {
    const dialog = await body().findByRole("dialog", { name: "Folder already exists" });
    await expect(dialog).toHaveTextContent("A folder named “photos” already exists in docs.");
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
      folder: "`docs`",
      others: 0,
    },
  },
  play: async () => {
    const dialog = await body().findByRole("dialog", { name: "Folder already exists" });
    await expect(buttonNames(dialog)).toEqual(["Keep both", "Replace", "Skip", "Cancel"]);
  },
};

/** Phones: a bottom sheet, two buttons to a row in the same order. */
export const Phone: Story = {
  args: { question: { ...meta.args.question, others: 2 } },
  ...phone,
  play: async () => {
    const sheet = await body().findByRole("dialog", { name: "File already exists" });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    await expect(buttonNames(sheet)).toEqual(["Keep both", "Replace", "Skip", "Cancel"]);
    await expect(sheet).toHaveTextContent("Apply to all 3 when possible");
    await expectFullRows(sheet, [
      ["Keep both", "Replace"],
      ["Skip", "Cancel"],
    ]);
  },
};
export const PhoneDark: Story = { ...Phone, globals: { ...phone.globals, theme: "dark" } };

/** A folder on phones: Merge first, and Cancel on the bottom row. */
export const PhoneFolder: Story = {
  args: { ...Folder.args },
  ...phone,
  play: async () => {
    const sheet = await body().findByRole("dialog", { name: "Folder already exists" });
    await expectFullRows(sheet, [["Merge", "Keep both"], ["Replace", "Skip"], ["Cancel"]]);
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
