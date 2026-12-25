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
          "The open Nest's moves and copies that didn't finish, a toast each. One that stopped names the move, with the button recovery needs. Pressing it turns the toast into the progress, then the result. A running one shows its progress. A record that can't be read has the CLI's line. Each stays until it's acted on or closed; closed, it comes back on the next page load while its move is still unfinished. A move the page already shows, as the Rename dialog does, gets none.",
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
      "A move from resources/samples/notes.txt to archive/notes.txt didn't finish.",
    );
    await userEvent.click(within(shown).getByRole("button", { name: "Finish move" }));
    await expect(args.onAct).toHaveBeenCalledOnce();
  },
};

export const StoppedWhileCopying: Story = {
  args: { toasts: [{ state: "stopped", transfer: stoppedCopying, error: null }] },
  play: async () => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent("stopped while copying. Nothing was removed.");
    await expect(within(shown).getByRole("button", { name: "Clean up" })).toBeVisible();
  },
};

export const StoppedCopy: Story = {
  args: { toasts: [{ state: "stopped", transfer: stoppedCopy, error: null }] },
  play: async () => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent("A copy from");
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
        error: recoveryError(stoppedMove, "Unable to write `archive/notes.txt`: the disk is full."),
      },
    ],
  },
  play: async () => {
    await expect(await shownToast()).toHaveTextContent(
      "Unable to finish the move: Unable to write archive/notes.txt: the disk is full.",
    );
  },
};

export const CleanUpFailed: Story = {
  args: {
    toasts: [
      {
        state: "stopped",
        transfer: stoppedCopying,
        error: recoveryError(stoppedCopying, "Permission denied."),
      },
    ],
  },
  play: async () => {
    await expect(await shownToast()).toHaveTextContent(
      "Unable to clean up the move: Permission denied.",
    );
  },
};

export const AnotherMoveRunning: Story = {
  args: {
    toasts: [
      {
        state: "stopped",
        transfer: stoppedMove,
        error: "Unable to move: another move is running in this Nest.",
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
    await expect(await shownToast()).toHaveTextContent("Renaming notes.txt to meeting-notes.txt");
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
    // A result goes after the usual time, so it has no Close.
    await expect(shown.querySelector('[data-slot="toast-close"]')).toBeNull();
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
      "Move canceled. resources/samples/notes.txt was left at its original location.",
    );
  },
};

export const Unreadable: Story = {
  args: { toasts: [], unreadable: true },
  play: async () => {
    const shown = await shownToast();
    await expect(shown).toHaveTextContent(
      "Unable to read transfer 0f6b1d7e-7a43-4a55-9c1e-1c2b3d4e5f61",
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
