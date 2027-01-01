import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient } from "@tanstack/react-query";
import type { TransferProgressReport } from "@nido/core/move-review";
import { useEffect } from "react";
import { expect, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { ApiError } from "@/api/api-client";
import { moveNotes, progressAt } from "../../../../.storybook/move-previews";
import type { UndoLabel } from "../undo/undo-sentences";
import { showUndoable } from "../undo/undo-toast";
import { conflictError, moved, previewGone, requestError, type MoveError } from "./move-sentences";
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
  | { toast: "moved"; button?: UndoLabel }
  | { toast: "stopped"; error: MoveError };

/** Shows one of Move's toasts, as a move would. */
function MoveToast({ shown }: { shown: Shown }) {
  useEffect(() => {
    if (shown.toast === "checking") showChecking(id);
    else if (shown.toast === "progress") showProgress(id, shown.progress, "Move");
    else if (shown.toast === "moved") {
      const { from, to } = moveNotes;
      if (!shown.button) showMoved(id, from, to);
      else {
        const change = { nestId: "nest", changeId: "change", toastId: id };
        const move = shown.button === "Undo" ? { from, to } : { from: to, to: from };
        const text = moved(move.from, move.to);
        const undoneText = moved(move.to, move.from);
        const original = { kind: "move" as const, from, to, nestName: "Personal" };
        showUndoable(new QueryClient(), { ...change, text, undoneText, original }, shown.button);
      }
    } else showStopped(id, shown.error);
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
const conflict = (code: string, path: string = moveNotes.to, reason?: string): Shown => ({
  toast: "stopped",
  error: conflictError(
    { code, message: "Core's message.", path, ...(reason && { reason }) },
    { ...moveNotes, to: path, action: "move", nestName: "Personal" },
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

/** The move message offers Undo for 10s. */
export const MovedWithUndo: Story = {
  args: { shown: { toast: "moved", button: "Undo" } },
  play: async () => {
    const shown = await body().findByRole("dialog");
    await expect(shown).toHaveTextContent(
      "Moved resources/samples/notes.txt to resources/notes.txt",
    );
    await expect(within(shown).getByRole("button", { name: "Undo" })).toBeVisible();
  },
};
export const MovedWithUndoDark: Story = { ...MovedWithUndo, ...dark };

/** After Undo, the paths switch places and the message offers Redo. */
export const UndoneWithRedo: Story = {
  args: { shown: { toast: "moved", button: "Redo" } },
  play: async () => {
    const shown = await body().findByRole("dialog");
    await expect(shown).toHaveTextContent(
      "Moved resources/notes.txt to resources/samples/notes.txt",
    );
    await expect(within(shown).getByRole("button", { name: "Redo" })).toBeVisible();
  },
};
export const UndoneWithRedoDark: Story = { ...UndoneWithRedo, ...dark };

export const NameTaken: Story = {
  args: { shown: conflict("target-exists") },
  play: says("An item named “notes.txt” already exists in resources."),
};
export const NameTakenDark: Story = { ...NameTaken, ...dark };

export const FolderNameTaken: Story = {
  args: { shown: conflict("target-exists", "resources/photos") },
  play: says("An item named “photos” already exists in resources."),
};

export const SourceGone: Story = {
  args: { shown: conflict("source-not-found") },
  play: says("“notes.txt” couldn't be found here."),
};

export const ChangedJustNow: Story = {
  args: { shown: conflict("stale-links", "resources/plan.md", "links-changed") },
  play: says("resources/plan.md has changed on disk. Try again."),
};

export const NameTakenAfterPreview: Story = {
  args: { shown: conflict("stale-target", moveNotes.to, "target-taken") },
  play: says("An item named “notes.txt” already exists in resources."),
};

export const TookTooLong: Story = {
  args: { shown: { toast: "stopped", error: previewGone("move") } },
  play: says("The move took too long to start. Try again."),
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
        { ...moveNotes, action: "move", nestName: "Personal" },
      ),
    },
  },
  play: says("You can't move items into “.nido”."),
};
export const ProtectedDark: Story = { ...Protected, ...dark };

/** The item is itself in `.nido` or a `.git`. */
export const ProtectedItem: Story = {
  args: { shown: conflict("source-protected", ".nido/notes.txt") },
  play: says("Items in “.nido” or “.git” can't be moved."),
};

export const IntoItself: Story = {
  args: { shown: conflict("source-target-overlap", moveNotes.from + "/child") },
  play: says("A folder can't be moved into itself."),
};

export const FolderMissing: Story = {
  args: { shown: conflict("target-parent-missing") },
  play: says("The destination folder resources couldn't be found."),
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
        "move",
      )!,
    },
  },
  play: says("Another move is running in this Nest."),
};
export const AnotherMoveRunningDark: Story = { ...AnotherMoveRunning, ...dark };
