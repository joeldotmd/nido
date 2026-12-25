import type { Meta, StoryObj } from "@storybook/react-vite";
import type { TransferProgressReport } from "@nido/core/move-review";
import { useEffect } from "react";
import { expect, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { ApiError } from "@/api/api-client";
import { moveNotes, progressAt } from "../../../../.storybook/move-previews";
import { conflictError, previewGone, requestError, type MoveError } from "./move-sentences";
import {
  showChecking,
  showMoved,
  showProgress,
  showStopped,
  SLOW_PREVIEW_TOAST,
} from "./rename-toasts";

const id = "moved-notes";

type Shown =
  | { toast: "checking" }
  | { toast: "progress"; progress: TransferProgressReport | null }
  | { toast: "moved" }
  | { toast: "stopped"; error: MoveError };

/** Shows one of Move's toasts, as a move would. */
function MoveToast({ shown }: { shown: Shown }) {
  useEffect(() => {
    if (shown.toast === "checking") showChecking(id);
    else if (shown.toast === "progress") showProgress(id, shown.progress, "Move");
    else if (shown.toast === "moved") showMoved(id, moveNotes.from, moveNotes.to);
    else showStopped(id, shown.error);
  }, [shown]);
  return <Toaster timeout={0} />;
}

const meta = {
  title: "Nido/Move/MoveToasts",
  tags: ["autodocs"],
  component: MoveToast,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 200 },
      description: {
        component:
          "A move's toasts, once the Move dialog has closed. Core taking a while to check the move says why; a move that takes a while shows its progress. It's one toast, updated in place, until it says the move is done or why it couldn't.",
      },
    },
  },
  beforeEach: () => {
    toast.close();
  },
} satisfies Meta<typeof MoveToast>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const body = () => within(document.body);

/** The sentence for the check's `code`, moving notes.txt up to `resources`. */
const conflict = (code: string, path: string = moveNotes.to, folder = false): Shown => ({
  toast: "stopped",
  error: conflictError(
    { code, message: "Core's message.", path },
    { ...moveNotes, rename: false, folder },
  ),
});

/** Plays a story by checking its toast says `text`. */
const says = (text: string | RegExp) => async () => {
  await expect(await body().findByRole("dialog")).toHaveTextContent(text);
};

export const Checking: Story = {
  args: { shown: { toast: "checking" } },
  play: says(SLOW_PREVIEW_TOAST),
};
export const CheckingDark: Story = { ...Checking, ...dark };

export const Copying: Story = {
  args: { shown: { toast: "progress", progress: progressAt("copying") } },
  play: async () => {
    const shown = await body().findByRole("dialog");
    await expect(shown).toHaveTextContent("Copying: 1,200 of 6,000");
    await expect(within(shown).getByRole("progressbar", { name: "Move" })).toBeDefined();
  },
};
export const CopyingDark: Story = { ...Copying, ...dark };

export const UpdatingLinks: Story = {
  args: { shown: { toast: "progress", progress: progressAt("updating-links") } },
  play: says("Updating links: 40 of 132 files"),
};

export const Moved: Story = {
  args: { shown: { toast: "moved" } },
  play: async () => {
    const shown = await body().findByRole("dialog");
    await expect(shown).toHaveTextContent(
      "Moved resources/samples/notes.txt to resources/notes.txt",
    );
    await expect(shown).not.toHaveTextContent(/links/);
  },
};
export const MovedDark: Story = { ...Moved, ...dark };

export const NameTaken: Story = {
  args: { shown: conflict("target-exists") },
  play: says(
    "Unable to move: another file with this name (notes.txt) already exists in this folder.",
  ),
};
export const NameTakenDark: Story = { ...NameTaken, ...dark };

export const FolderNameTaken: Story = {
  args: { shown: conflict("target-exists", moveNotes.to, true) },
  play: says(
    "Unable to move: another folder with this name (notes.txt) already exists in this folder.",
  ),
};

export const SourceGone: Story = {
  args: { shown: conflict("source-not-found") },
  play: says("Unable to move: notes.txt was moved or deleted."),
};

export const ChangedJustNow: Story = {
  args: { shown: conflict("stale-links", "resources/plan.md") },
  play: says("Unable to move: resources/plan.md changed just now. Try again."),
};

export const SomethingChanged: Story = {
  args: { shown: conflict("stale-target") },
  play: says("Unable to move: something changed just now. Try again."),
};

export const TookTooLong: Story = {
  args: { shown: { toast: "stopped", error: previewGone(false) } },
  play: says("Unable to move: it took too long to start. Try again."),
};

/** Moved into `.nido`: Core names the folder. */
export const Protected: Story = {
  args: {
    shown: {
      toast: "stopped",
      error: conflictError(
        {
          code: "target-protected",
          message: "Core's message.",
          path: ".nido/notes.txt",
          protectedName: { name: ".nido", ownName: false },
        },
        { ...moveNotes, rename: false, folder: false },
      ),
    },
  },
  play: says("Unable to move: Items can't be moved into .nido."),
};
export const ProtectedDark: Story = { ...Protected, ...dark };

/** The item is itself in `.nido` or a `.git`. */
export const ProtectedItem: Story = {
  args: { shown: conflict("source-protected", ".nido/notes.txt") },
  play: says("Unable to move: Items in .nido or .git can't be moved."),
};

export const IntoItself: Story = {
  args: { shown: conflict("source-target-overlap", moveNotes.to, true) },
  play: says("Unable to move: a folder can't go inside itself."),
};

export const FolderMissing: Story = {
  args: { shown: conflict("target-parent-missing") },
  play: says("Unable to move: the folder resources doesn't exist."),
};

export const AnotherMoveRunning: Story = {
  args: {
    shown: {
      toast: "stopped",
      error: requestError(
        new ApiError(
          "conflict",
          409,
          {
            code: "move-running",
            message: "Unable to move: another move is running in this Nest.",
          },
          "Conflict",
        ),
        moveNotes.from,
        false,
      )!,
    },
  },
  play: says("Unable to move: another move is running in this Nest."),
};
export const AnotherMoveRunningDark: Story = { ...AnotherMoveRunning, ...dark };
