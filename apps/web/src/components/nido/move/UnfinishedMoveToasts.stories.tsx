import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import {
  runningAt,
  stoppedCopy,
  stoppedCopying,
  stoppedMove,
  stoppedRename,
  unreadableRecord,
} from "../../../../.storybook/unfinished-transfers";
import { recoveryError } from "./transfer-sentences";
import {
  transferToastOptions,
  unreadableToastOptions,
  type TransferToast,
} from "./UnfinishedMoveToasts";

/** Shows each of `toasts` as the page would, oldest first. */
function TransferToasts({
  toasts,
  unreadable = false,
  onAct,
}: {
  toasts: TransferToast[];
  unreadable?: boolean;
  onAct(): void;
}) {
  useEffect(() => {
    toasts.forEach((view, index) =>
      toast.add({ id: `story-${index}`, ...transferToastOptions(view, onAct) }),
    );
    if (unreadable)
      toast.add({ id: "story-unreadable", ...unreadableToastOptions(unreadableRecord) });
  }, [toasts, unreadable, onAct]);
  return <Toaster />;
}

const meta = {
  title: "Nido/Move/UnfinishedMoveToasts",
  tags: ["autodocs"],
  component: TransferToasts,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 280 },
      description: {
        component:
          "Each unfinished move or copy has a notice unless you’re already following it elsewhere. Finish completes the transfer. “Remove incomplete copy” leaves the original in place. Closing the notice hides it until the next reload. If a record can’t be read, the notice shows its path.",
      },
    },
  },
  args: { onAct: fn() },
  beforeEach: () => {
    toast.close();
  },
} satisfies Meta<typeof TransferToasts>;

export default meta;
type Story = StoryObj<typeof meta>;

const shownToast = () => within(document.body).findByRole("dialog");

export const Stopped: Story = {
  args: { toasts: [{ state: "stopped", transfer: stoppedMove, error: null }] },
  play: async ({ args }) => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent(
      "The move from resources/samples/notes.txt to archive/notes.txt didn't finish.",
    );
    await userEvent.click(within(shown).getByRole("button", { name: "Finish move" }));
    await expect(args.onAct).toHaveBeenCalledOnce();
  },
};

export const StoppedWhileCopying: Story = {
  args: { toasts: [{ state: "stopped", transfer: stoppedCopying, error: null }] },
  play: async () => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent(
      "stopped before copying finished. The original is still in place.",
    );
    await expect(
      within(shown).getByRole("button", { name: "Remove incomplete copy" }),
    ).toBeVisible();
  },
};

export const StoppedCopy: Story = {
  args: { toasts: [{ state: "stopped", transfer: stoppedCopy, error: null }] },
  play: async () => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent("The copy from");
    await expect(within(shown).getByRole("button", { name: "Finish copy" })).toBeVisible();
  },
};

/** A finish that didn't work says why, with the button to try again. */
export const FinishFailed: Story = {
  args: {
    toasts: [
      {
        state: "stopped",
        transfer: stoppedMove,
        error: recoveryError(
          { message: "ENOSPC: no space left", systemCode: "ENOSPC" },
          stoppedMove,
        ),
      },
    ],
  },
  play: async () => {
    await expect(await shownToast()).toHaveTextContent("The disk is full.");
  },
};

export const CleanUpFailed: Story = {
  args: {
    toasts: [
      {
        state: "stopped",
        transfer: stoppedCopying,
        error: recoveryError({ systemCode: "EACCES" }, stoppedCopying),
      },
    ],
  },
  play: async () => {
    await expect(await shownToast()).toHaveTextContent(
      "You don't have permission to remove the incomplete copy.",
    );
  },
};

export const AnotherMoveRunning: Story = {
  args: {
    toasts: [
      {
        state: "stopped",
        transfer: stoppedMove,
        error: "Another move is running in this Nest.",
      },
    ],
  },
};

/** After Finish move: the bar and the step's line, and no button but Close. */
export const Finishing: Story = {
  args: {
    toasts: [
      { state: "running", transfer: runningAt(stoppedMove, "updating-links"), pressed: "finish" },
    ],
  },
  play: async () => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent(
      "Finishing the move from resources/samples/notes.txt to archive/notes.txt",
    );
    await expect(shown).toHaveTextContent("Updating links: 40 of 132 files");
    await expect(shown).not.toHaveTextContent("safe to close");
    await expect(within(shown).getByRole("progressbar")).toBeVisible();
    const title = shown.querySelector("[data-slot=toast-title]")!;
    await expect(getComputedStyle(title).fontWeight).toBe("400");
  },
};

/** Before its record says how far it is, the bar pulses with no line. */
export const CleaningUp: Story = {
  args: {
    toasts: [{ state: "running", transfer: runningAt(stoppedCopying, null), pressed: "clean-up" }],
  },
};

/** A move still running after a reload, or from the CLI. */
export const Moving: Story = {
  args: {
    toasts: [{ state: "running", transfer: runningAt(stoppedMove, "copying"), pressed: null }],
  },
};

export const Renaming: Story = {
  args: {
    toasts: [{ state: "running", transfer: runningAt(stoppedRename, "verifying"), pressed: null }],
  },
  play: async () => {
    await expect(await shownToast()).toHaveTextContent(
      "Renaming “notes.txt” to “meeting-notes.txt”",
    );
  },
};

export const Copying: Story = {
  args: {
    toasts: [{ state: "running", transfer: runningAt(stoppedCopy, "copying"), pressed: null }],
  },
};

export const Moved: Story = {
  args: { toasts: [{ state: "done", transfer: stoppedMove }] },
  play: async () => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent("Moved resources/samples/notes.txt to archive/notes.txt");
    // The result closes automatically after the usual delay. It also has a Close button.
    await expect(shown.querySelector('[data-slot="toast-close"]')).not.toBeNull();
  },
};

export const Renamed: Story = {
  args: { toasts: [{ state: "done", transfer: stoppedRename }] },
};

export const Copied: Story = {
  args: { toasts: [{ state: "done", transfer: stoppedCopy }] },
};

export const Canceled: Story = {
  args: { toasts: [{ state: "canceled", transfer: stoppedCopying }] },
  play: async () => {
    await expect(await shownToast()).toHaveTextContent(
      "Move canceled. The original is still at resources/samples/notes.txt.",
    );
  },
};

export const Unreadable: Story = {
  args: { toasts: [], unreadable: true },
  play: async () => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent(
      "The transfer record at .nido/transactions/transfers/0f6b1d7e-7a43-4a55-9c1e-1c2b3d4e5f61",
    );
    await expect(shown.querySelector('[data-slot="toast-action"]')).toBeNull();
  },
};

/** One toast each; at most three show, and the others once one goes. */
export const Several: Story = {
  args: {
    toasts: [
      { state: "stopped", transfer: stoppedCopying, error: null },
      { state: "running", transfer: runningAt(stoppedRename, "copying"), pressed: null },
      { state: "stopped", transfer: stoppedMove, error: null },
    ],
    unreadable: true,
  },
};

/** Close takes the toast away. */
export const Closed: Story = {
  args: { toasts: [{ state: "stopped", transfer: stoppedMove, error: null }] },
  play: async () => {
    const shown = await shownToast();
    const close = shown.querySelector<HTMLElement>('[data-slot="toast-close"]');
    if (!close) throw new Error("The toast has no Close.");
    await userEvent.click(close);
    await waitFor(() =>
      expect(within(document.body).queryByRole("dialog")).not.toBeInTheDocument(),
    );
  },
};
