import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { demoItem } from "../../../../.storybook/demo-items";
import { blockedPreview, renameNotes } from "../../../../.storybook/move-previews";
import {
  conflictError,
  failedError,
  joinErrors,
  NAME_HAS_SLASH,
  previewGone,
} from "./move-sentences";
import { RenameField } from "./RenameField";

const notes = demoItem("resources/samples/notes.txt");
const samples = demoItem("resources/samples");

/** A conflict's sentence, as Rename words it for renaming `notes.txt`. */
function conflict(code: string, message: string) {
  const preview = blockedPreview(code, message);
  if (preview.state !== "blocked") throw new Error("Not a blocked preview.");
  const [found] = preview.conflicts;
  if (!found) throw new Error("No conflict.");
  return conflictError(found, { ...renameNotes, rename: true }).message;
}

const meta = {
  title: "Nido/Move/RenameField",
  tags: ["autodocs"],
  component: RenameField,
  parameters: {
    docs: {
      description: {
        component:
          "An item's name as a field, in place of the name where it's shown: in the sidebar, on a Contents card or row, or in the breadcrumb. It opens with the name before the extension selected. Enter, or clicking away, renames; Escape puts the old name back. A name Core refuses keeps the field open, with why under it. While Core checks the name, it can't be changed.",
      },
    },
  },
  decorators: [
    (Story) => (
      // Include the row so the background and outline cover the padding around the name.
      <div className="w-72 pb-24">
        <div className="nido-rename-row rounded-navigation flex min-h-(--nav-row-height) items-center px-(--nav-row-padding-x)">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    renaming: {
      item: notes,
      error: null,
      busy: false,
      onRename: fn(),
      onCancel: fn(),
      onEdit: fn(),
    },
  },
} satisfies Meta<typeof RenameField>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };

/** Types `name` over the selected name, as the owner would before Core answered. */
const typed =
  (name: string): Story["play"] =>
  async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", { name: "Name" });
    await userEvent.clear(field);
    await userEvent.type(field, name);
  };

const withError = (error: string, item = notes) => ({
  args: { renaming: { ...meta.args.renaming, item, error } },
});

export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByRole<HTMLInputElement>("textbox", { name: "Name" });
    await expect(field).toHaveFocus();
    await expect([field.selectionStart, field.selectionEnd]).toEqual([0, "notes".length]);
    await userEvent.keyboard("meeting-notes{Enter}");
    await expect(args.renaming.onRename).toHaveBeenCalledWith("meeting-notes.txt");
  },
};
export const DefaultDark: Story = { ...dark };

/** A folder's whole name is selected. */
export const Folder: Story = {
  args: { renaming: { ...meta.args.renaming, item: samples } },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole<HTMLInputElement>("textbox", { name: "Name" });
    await expect([field.selectionStart, field.selectionEnd]).toEqual([0, "samples".length]);
  },
};
export const FolderDark: Story = { ...Folder, ...dark };

/** Escape puts the old name back. */
export const Escape: Story = {
  play: async ({ args }) => {
    await userEvent.keyboard("{Escape}");
    await expect(args.renaming.onCancel).toHaveBeenCalled();
  },
};

/** Core is checking the name: it can't be changed meanwhile. */
export const Checking: Story = {
  args: { renaming: { ...meta.args.renaming, busy: true } },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", { name: "Name" });
    await expect(field).toHaveAttribute("readonly");
    await expect(field).toHaveAttribute("aria-busy", "true");
  },
};
export const CheckingDark: Story = { ...Checking, ...dark };

export const NameTaken: Story = {
  ...withError(conflict("target-exists", "The target already exists.")),
  play: async (context) => {
    await typed("meeting-notes.txt")!(context);
    const field = within(context.canvasElement).getByRole("textbox", { name: "Name" });
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(
      "A file or folder named meeting-notes.txt already exists at this location. Choose a different name.",
    );
  },
};
export const NameTakenDark: Story = { ...NameTaken, ...dark };

export const FolderNameTaken: Story = {
  ...withError(conflict("target-exists", "The target already exists."), samples),
  play: typed("meeting-notes.txt"),
};
export const FolderNameTakenDark: Story = { ...FolderNameTaken, ...dark };

export const NameHasSlash: Story = {
  ...withError(NAME_HAS_SLASH),
  play: typed("notes/meeting-notes.txt"),
};
export const NameHasSlashDark: Story = { ...NameHasSlash, ...dark };

export const SourceGone: Story = {
  ...withError(conflict("source-not-found", "The source isn't there.")),
  play: typed("meeting-notes.txt"),
};
export const SourceGoneDark: Story = { ...SourceGone, ...dark };

export const Protected: Story = {
  ...withError(conflict("source-protected", "The source is protected.")),
  play: typed("meeting-notes.txt"),
};
export const ProtectedDark: Story = { ...Protected, ...dark };

/** Renamed to `.git`: Core names it as the new name. */
export const NamedGit: Story = {
  ...withError(
    conflictError(
      {
        code: "target-protected",
        message: "Unable to write in `.git`.",
        path: "resources/samples/.git",
        protectedName: { name: ".git", ownName: true },
      },
      { ...renameNotes, rename: true },
    ).message,
  ),
  play: typed(".git"),
};
export const NamedGitDark: Story = { ...NamedGit, ...dark };

/** A conflict that isn't worded yet keeps Core's message. */
export const OtherConflict: Story = {
  ...withError(conflict("source-symlink", "The source is a symbolic link.")),
  play: typed("meeting-notes.txt"),
};
export const OtherConflictDark: Story = { ...OtherConflict, ...dark };

const linkChanged = (path: string) =>
  conflictError(
    { code: "stale-links", reason: "links-changed", message: "", path },
    { ...renameNotes, rename: true },
  );

/** One line per file that changed. */
export const ChangedJustNow: Story = {
  ...withError(
    joinErrors([linkChanged("resources/reading-list.md"), linkChanged("projects/nido/plan.md")])!
      .message,
  ),
  play: typed("meeting-notes.txt"),
};
export const ChangedJustNowDark: Story = { ...ChangedJustNow, ...dark };

export const TookTooLong: Story = {
  ...withError(previewGone(true).message),
  play: typed("meeting-notes.txt"),
};
export const TookTooLongDark: Story = { ...TookTooLong, ...dark };

export const Failed: Story = {
  ...withError(failedError({ code: "internal", message: "The disk is read-only." }).message),
  play: typed("meeting-notes.txt"),
};
export const FailedDark: Story = { ...Failed, ...dark };
