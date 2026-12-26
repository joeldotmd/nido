import type { Meta, StoryObj } from "@storybook/react-vite";
import type { UploadFailedItem } from "@nido/core/content-contract";
import { useEffect } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { ApiError } from "@/api/api-client";
import { showIncomplete, showUploaded, showUploadError, showUploading } from "./upload-toasts";

const id = "upload-story";
const onRetry = fn();

type Shown =
  | { toast: "uploading" | "uploaded"; names: string[] }
  | { toast: "incomplete"; sent: string[]; landed: string[]; failed: UploadFailedItem[] }
  | { toast: "error"; error: unknown };

/** Shows one of Upload's toasts, as an upload into `Docs` would. */
function UploadToast({ shown }: { shown: Shown }) {
  useEffect(() => {
    switch (shown.toast) {
      case "uploading":
        return showUploading(id, shown.names, "Docs");
      case "uploaded":
        return showUploaded(id, shown.names, "Docs");
      case "incomplete":
        return showIncomplete(id, shown, onRetry);
      case "error":
        return showUploadError(id, shown.error);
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
          "An upload's one toast, updated in place: sending, then what landed. When some items didn't land, it lists them with why, offers Retry for just those, and stays until it's closed. The folder reloads either way.",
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
      "3 of 5 items uploaded. “photos” and “notes.md” didn't: the disk is full.",
    );
    await userEvent.click(within(shown).getByRole("button", { name: "Retry" }));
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
    "1 of 4 items uploaded. “photos” didn't: something has the file open. “notes.md” didn't: something went wrong (EIO). “late.txt” didn't: the upload stopped first.",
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
  play: says("1 of 2 items uploaded. A folder named notes already exists in docs/photos."),
};

export const Refused: Story = {
  args: {
    shown: {
      toast: "error",
      error: new ApiError(
        "refused",
        400,
        { code: "protected", message: "Unable to upload into `.nido`." },
        "",
      ),
    },
  },
  play: says("Unable to upload: Unable to upload into .nido."),
};

/** A Replace whose old item couldn't move to trash: Core's sentence, with its reason. */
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
        },
      ],
    },
  },
  play: says(
    "1 of 2 items uploaded. Unable to move Docs/budget.xlsx to trash: it is being used by another app.",
  ),
};
export const IncompleteReplaceDark: Story = { ...IncompleteReplace, ...dark };
export const IncompleteReplacePhone: Story = { ...IncompleteReplace, ...phone };
export const IncompleteReplacePhoneDark: Story = {
  ...IncompleteReplace,
  globals: { ...phone.globals, ...dark.globals },
};
