import type { Meta, StoryObj } from "@storybook/react-vite";
import type { MovePreview, TransferProgressReport } from "@nido/core/move-review";
import { useEffect } from "react";
import { expect, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { ApiError } from "@/api/api-client";
import { moveId, progressAt, renameNotes } from "../../../../.storybook/move-previews";
import { interruptedError, requestError, type MoveError } from "./move-sentences";
import {
  showChecking,
  showProgress,
  showRenamed,
  showStopped,
  SLOW_PREVIEW_TOAST,
} from "./rename-toasts";

const id = "moved-notes";

type Shown =
  | { toast: "checking" }
  | { toast: "progress"; progress: TransferProgressReport | null }
  | { toast: "renamed" }
  | { toast: "stopped"; error: MoveError };

/** Shows one of Rename's toasts, as a rename would. */
function RenameToast({ shown }: { shown: Shown }) {
  useEffect(() => {
    if (shown.toast === "checking") showChecking();
    else if (shown.toast === "progress") showProgress(id, shown.progress);
    else if (shown.toast === "renamed") showRenamed(id, renameNotes.from, renameNotes.to);
    else showStopped(id, shown.error);
  }, [shown]);
  return <Toaster timeout={0} />;
}

const meta = {
  title: "Nido/Move/RenameToasts",
  tags: ["autodocs"],
  component: RenameToast,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 200 },
      description: {
        component:
          "A rename's toasts. Core taking a while to check the new name says why. Once the field has closed, a rename that takes a while shows its progress in one toast, updated in place: the bar and the step's line, until it says the rename is done, or why it stopped.",
      },
    },
  },
  beforeEach: () => {
    toast.close();
  },
} satisfies Meta<typeof RenameToast>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const body = () => within(document.body);

const interrupted = (recovery: "rolled-back" | "required") =>
  ({
    ...renameNotes,
    id: moveId,
    state: "interrupted",
    recovery,
    message: "the disk is full.",
  }) satisfies MovePreview;

export const Checking: Story = {
  args: { shown: { toast: "checking" } },
  play: async () => {
    await expect(await body().findByRole("dialog")).toHaveTextContent(SLOW_PREVIEW_TOAST);
  },
};
export const CheckingDark: Story = { ...Checking, ...dark };

/** Before the move's record is written: the bar shows no amount yet. */
export const Starting: Story = { args: { shown: { toast: "progress", progress: null } } };
export const StartingDark: Story = { ...Starting, ...dark };

export const Copying: Story = {
  args: { shown: { toast: "progress", progress: progressAt("copying") } },
  play: async () => {
    const shown = await body().findByRole("dialog");
    await expect(shown).toHaveTextContent("Copying: 1,200 of 6,000");
    await expect(within(shown).getByRole("progressbar", { name: "Rename" })).toBeDefined();
    await expect(shown).not.toHaveTextContent(/safe to close/);
  },
};
export const CopyingDark: Story = { ...Copying, ...dark };

export const CheckingCopies: Story = {
  args: { shown: { toast: "progress", progress: progressAt("verifying") } },
};
export const CheckingCopiesDark: Story = { ...CheckingCopies, ...dark };

export const Removing: Story = {
  args: { shown: { toast: "progress", progress: progressAt("removing-source") } },
  play: async () => {
    await expect(await body().findByRole("dialog")).toHaveTextContent(
      "Removing files from the old location: 1,200 of 6,000",
    );
  },
};
export const RemovingDark: Story = { ...Removing, ...dark };

export const UpdatingLinks: Story = {
  args: { shown: { toast: "progress", progress: progressAt("updating-links") } },
};
export const UpdatingLinksDark: Story = { ...UpdatingLinks, ...dark };

export const Finishing: Story = {
  args: { shown: { toast: "progress", progress: progressAt("finalizing") } },
};
export const FinishingDark: Story = { ...Finishing, ...dark };

export const Renamed: Story = {
  args: { shown: { toast: "renamed" } },
  play: async () => {
    await expect(await body().findByRole("dialog")).toHaveTextContent(
      "Renamed notes.txt to meeting-notes.txt",
    );
  },
};
export const RenamedDark: Story = { ...Renamed, ...dark };

export const StoppedUndone: Story = {
  args: { shown: { toast: "stopped", error: interruptedError(interrupted("rolled-back"), true) } },
};
export const StoppedUndoneDark: Story = { ...StoppedUndone, ...dark };

export const StoppedToFinish: Story = {
  args: { shown: { toast: "stopped", error: interruptedError(interrupted("required"), true) } },
};
export const StoppedToFinishDark: Story = { ...StoppedToFinish, ...dark };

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
        renameNotes.from,
        true,
      )!,
    },
  },
};
export const AnotherMoveRunningDark: Story = { ...AnotherMoveRunning, ...dark };

/** A read of the running rename that failed for a reason other than a lost connection. */
export const CantFollow: Story = {
  args: {
    shown: {
      toast: "stopped",
      error: requestError(new Error("The move's record can't be read."), renameNotes.from, true)!,
    },
  },
};
export const CantFollowDark: Story = { ...CantFollow, ...dark };
