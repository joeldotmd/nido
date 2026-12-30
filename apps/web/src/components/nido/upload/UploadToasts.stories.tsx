import type { Meta, StoryObj } from "@storybook/react-vite";
import type { UploadFailedItem } from "@nido/core/content-contract";
import { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { ApiError } from "@/api/api-client";
import { showUndoable } from "../undo/undo-toast";
import { uploadedReplacing } from "./upload-sentences";
import { showIncomplete, showUploaded, showUploadError, showUploading } from "./upload-toasts";

const id = "upload-story";
const onRetry = fn();

type Shown =
  | { toast: "uploading" | "uploaded"; names: string[] }
  | { toast: "replaced"; button: "Undo" | "Redo" }
  | { toast: "incomplete"; sent: string[]; landed: string[]; failed: UploadFailedItem[] }
  | { toast: "error"; error: unknown; file?: string };

/** Shows one of Upload's toasts, as an upload into `Docs` would. */
function UploadToast({ shown }: { shown: Shown }) {
  useEffect(() => {
    switch (shown.toast) {
      case "uploading":
        return showUploading(id, shown.names, "Docs");
      case "uploaded":
        return showUploaded(id, shown.names, "Docs");
      case "replaced": {
        const path = "Docs/budget.xlsx";
        const item = { name: "budget.xlsx", path, outcome: "replaced" } as const;
        const { text, undoneText } = uploadedReplacing([item], [path], "Docs");
        const undone = shown.button === "Redo";
        return showUndoable(
          new QueryClient(),
          {
            nestId: "nest",
            changeId: "upload",
            toastId: id,
            text: undone ? undoneText : text,
            undoneText: undone ? text : undoneText,
            original: { kind: "upload", path, several: false, nestName: "Personal" },
          },
          shown.button,
        );
      }
      case "incomplete":
        return showIncomplete(
          id,
          { ...shown, kinds: new Map([["photos", "folder"]]), nestName: "Personal" },
          onRetry,
        );
      case "error":
        return showUploadError(id, shown.error, shown.file);
    }
  }, [shown]);
  return <Toaster timeout={0} />;
}

const meta = {
  title: "Nido/Upload/UploadToasts",
  tags: ["autodocs"],
  component: UploadToast,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 200 },
      description: {
        component:
          "One notice shows upload progress and the result. If some items didn’t upload, it lists the reasons. Retry sends only the missing items.",
      },
    },
  },
  beforeEach: () => {
    toast.close();
    onRetry.mockClear();
  },
} satisfies Meta<typeof UploadToast>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
const body = () => within(document.body);

const says = (text: string) => async () => {
  await expect(await body().findByRole("dialog")).toHaveTextContent(text);
};

export const Uploading: Story = {
  args: { shown: { toast: "uploading", names: ["a.txt", "b.txt", "photos"] } },
  play: says("Uploading 3 items to “Docs”…"),
};

export const Uploaded: Story = {
  args: { shown: { toast: "uploaded", names: ["report.pdf"] } },
  play: says("Uploaded “report.pdf” to “Docs”"),
};
export const UploadedDark: Story = { ...Uploaded, ...dark };

/** The original file is in the trash. The toast offers Undo. */
export const Replaced: Story = {
  name: "File replaced on upload",
  args: { shown: { toast: "replaced", button: "Undo" } },
  play: async () => {
    await says("Uploaded “budget.xlsx” to “Docs”. The old one is in the trash.")();
    await expect(body().getByRole("button", { name: "Undo" })).toBeVisible();
  },
};
export const ReplacedDark: Story = { ...Replaced, ...dark, name: "File replaced on upload (dark)" };
export const ReplacedPhone: Story = {
  ...Replaced,
  ...phone,
  name: "File replaced on upload (phone)",
};

/** Undo restored the original file. The toast now offers Redo. */
export const ReplacedUndone: Story = {
  name: "Original file restored after Undo",
  args: { shown: { toast: "replaced", button: "Redo" } },
  play: async () => {
    await says("Restored Docs/budget.xlsx")();
    await expect(body().getByRole("button", { name: "Redo" })).toBeVisible();
  },
};
export const ReplacedUndoneDark: Story = {
  ...ReplacedUndone,
  ...dark,
  name: "Original file restored after Undo (dark)",
};

/** Two items didn't land, for one reason. Retry sends just those. */
export const Incomplete: Story = {
  args: {
    shown: {
      toast: "incomplete",
      sent: ["a.txt", "b.txt", "photos", "notes.md", "c.txt"],
      landed: ["a.txt", "b.txt", "c.txt"],
      failed: [
        { name: "photos", reason: "disk-full", code: "ENOSPC" },
        { name: "notes.md", reason: "disk-full", code: "ENOSPC" },
      ],
    },
  },
  play: async () => {
    const shown = await body().findByRole("dialog");
    await expect(shown).toHaveTextContent(
      "3 of 5 items uploaded. The disk is full. “photos” and “notes.md” couldn’t be uploaded.",
    );
    await userEvent.click(within(shown).getByRole("button", { name: "Retry missing items" }));
    await expect(onRetry).toHaveBeenCalledOnce();
  },
};
export const IncompleteDark: Story = { ...Incomplete, ...dark };
export const IncompletePhone: Story = { ...Incomplete, ...phone };

/** Each reason a sentence of its own; an item the upload never got to stopped first. */
export const IncompleteForSeveralReasons: Story = {
  args: {
    shown: {
      toast: "incomplete",
      sent: ["a.txt", "photos", "notes.md", "late.txt"],
      landed: ["a.txt"],
      failed: [
        { name: "photos", reason: "in-use" },
        { name: "notes.md", reason: "other", code: "EIO" },
      ],
    },
  },
  play: says(
    "1 of 4 items uploaded. “photos” is in use. The drive reported an error while uploading “notes.md”. The upload stopped before it reached “late.txt”.",
  ),
};

export const FolderInPlace: Story = {
  args: {
    shown: {
      toast: "incomplete",
      sent: ["photos", "other.txt"],
      landed: ["other.txt"],
      failed: [{ name: "photos", reason: "folder-in-place", path: "docs/photos/notes" }],
    },
  },
  play: says("1 of 2 items uploaded. A folder named “notes” already exists in docs/photos."),
};

export const Refused: Story = {
  args: {
    shown: {
      toast: "error",
      error: new ApiError(
        "refused",
        400,
        {
          code: "protected",
          message: "Unable to write in `.nido`: `.nido/a`",
          uploadRefusal: { reason: "protected", path: ".nido" },
        },
        "",
      ),
    },
  },
  play: says("You can't upload files to “.nido”."),
};

/** The server rejected this file as too large without specifying a size limit. */
export const TooLarge: Story = {
  args: {
    shown: {
      toast: "error",
      error: new ApiError("refused", 413, null, "Request refused."),
      file: "report.pdf",
    },
  },
  play: says("“report.pdf” is too large to upload."),
};

/** A Replace whose old item couldn't move to trash: the trash's reason. */
export const IncompleteReplace: Story = {
  args: {
    shown: {
      toast: "incomplete",
      sent: ["budget.xlsx", "notes.md"],
      landed: ["notes.md"],
      failed: [
        {
          name: "budget.xlsx",
          reason: "other",
          message: "Unable to move `Docs/budget.xlsx` to trash: it is being used by another app.",
          trash: {
            code: "not-permitted",
            refusal: { action: "trash", path: "Docs/budget.xlsx", systemCode: "EBUSY" },
          },
        },
      ],
    },
  },
  play: says(
    "1 of 2 items uploaded. The existing item Docs/budget.xlsx is in use and couldn't be moved to trash.",
  ),
};
export const IncompleteReplaceDark: Story = { ...IncompleteReplace, ...dark };
export const IncompleteReplacePhone: Story = { ...IncompleteReplace, ...phone };
export const IncompleteReplacePhoneDark: Story = {
  ...IncompleteReplace,
  globals: { ...phone.globals, ...dark.globals },
};
