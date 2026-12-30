import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import {
  undoFailedText,
  undoNotReceivedText,
  undoOfflineText,
  undoUnconfirmedText,
  type OriginalChange,
  type UndoMessage as Message,
} from "./undo-sentences";
import { showUndoMessage } from "./undo-toast";

/** Keep the toast open so the story shows the message you’d see after pressing Undo or Redo. */
function UndoMessage({ message }: { message: Message }) {
  useEffect(() => showUndoMessage("undo", message, true), [message]);
  return <Toaster timeout={0} />;
}

const meta = {
  title: "Nido/Undo/UndoToasts",
  tags: ["autodocs"],
  component: UndoMessage,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 200 },
      description: {
        component:
          "Each message names the item and explains what happened. If the connection drops, the app checks the result when it reconnects.",
      },
    },
  },
  beforeEach: () => {
    toast.close();
  },
} satisfies Meta<typeof UndoMessage>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const nestName = "Personal";
const move: OriginalChange = { kind: "move", from: "inbox/notes", to: "work/notes", nestName };
const rename: OriginalChange = { kind: "rename", from: "work/draft", to: "work/notes", nestName };
const trash: OriginalChange = { kind: "trash", path: "work/notes", nestName };

/**
 * Check that the description appears below the title in a different color and that neither Undo nor
 * Redo appears as a button.
 */
const says = (title: string, description: string) => async () => {
  const shown = await within(document.body).findByRole("dialog");
  const above = shown.querySelector("[data-slot=toast-title]")!;
  await expect(above).toHaveTextContent(title);
  await expect(getComputedStyle(above).fontWeight).toBe("600");
  const below = shown.querySelector("[data-slot=toast-description]")!;
  await expect(below.textContent).toBe(description);
  await expect(getComputedStyle(below).color).not.toBe(getComputedStyle(shown).color);
  await expect(within(shown).queryByRole("button", { name: /Undo|Redo/ })).toBeNull();
};

export const MoveOffline: Story = {
  args: { message: undoOfflineText(move, "Undo", "dropped") },
  play: says(
    "The connection dropped during Undo",
    "Once you’re back online, the app will check whether “notes” moved back to inbox.",
  ),
};
export const MoveOfflineDark: Story = { ...MoveOffline, ...dark };

export const MoveUnreachable: Story = {
  args: { message: undoOfflineText(move, "Undo", "unreachable") },
  play: says(
    "Undo is waiting for the server",
    "When the app reconnects, it’ll check whether “notes” moved back to inbox.",
  ),
};
export const MoveUnreachableDark: Story = { ...MoveUnreachable, ...dark };

export const TrashOffline: Story = {
  args: { message: undoOfflineText(trash, "Undo", "dropped") },
  play: says(
    "The connection dropped during Undo",
    "Once you’re back online, the app will check whether “notes” was restored to work.",
  ),
};
export const TrashOfflineDark: Story = { ...TrashOffline, ...dark };

export const RedoOffline: Story = {
  args: { message: undoOfflineText(move, "Redo", "dropped") },
  play: says(
    "The connection dropped during Redo",
    "Once you’re back online, the app will check whether “notes” moved to work.",
  ),
};
export const RedoOfflineDark: Story = { ...RedoOffline, ...dark };

export const MoveNotReceived: Story = {
  args: { message: undoNotReceivedText(move, "Undo") },
  play: says(
    "Undo failed",
    "“notes” couldn’t be moved back to inbox because the connection dropped before the request reached the server.",
  ),
};
export const MoveNotReceivedDark: Story = { ...MoveNotReceived, ...dark };

export const MoveStopped: Story = {
  args: { message: undoFailedText({ code: "incomplete" }, move, "Undo", false, { item: null }) },
  play: says("Undo didn’t finish", "Look in inbox and work to see where “notes” is now."),
};
export const MoveStoppedDark: Story = { ...MoveStopped, ...dark };

export const MoveStoppedInPlace: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, move, "Undo", false, {
      item: { in: "nest", path: "work/notes" },
    }),
  },
  play: says(
    "Undo failed",
    "“notes” is still in work because the move back to inbox stopped partway.",
  ),
};
export const MoveStoppedInPlaceDark: Story = { ...MoveStoppedInPlace, ...dark };

export const MoveStoppedMoved: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, move, "Undo", false, {
      item: { in: "nest", path: "inbox/notes" },
    }),
  },
  play: says("Undo didn’t finish", "“notes” is back in inbox."),
};
export const MoveStoppedMovedDark: Story = { ...MoveStoppedMoved, ...dark };

export const MoveStoppedElsewhere: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, move, "Undo", false, {
      item: { in: "nest", path: "archive/notes" },
    }),
  },
  play: says("Undo didn’t finish", "“notes” is now at archive/notes."),
};
export const MoveStoppedElsewhereDark: Story = { ...MoveStoppedElsewhere, ...dark };

export const MoveStoppedCopying: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, move, "Undo", false, {
      item: { in: "nest", path: "work/notes" },
      leftover: "inbox/notes",
    }),
  },
  play: says(
    "Undo didn’t finish",
    "The complete copy of “notes” is still in work, and an incomplete copy is in inbox.",
  ),
};
export const MoveStoppedCopyingDark: Story = { ...MoveStoppedCopying, ...dark };

export const MoveStoppedReplaced: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, move, "Undo", false, {
      item: { in: "nest", path: "inbox/notes" },
      replaced: { in: "trash" },
    }),
  },
  play: says(
    "Undo didn’t finish",
    "“notes” is back in inbox, but the item it replaced is still in the trash.",
  ),
};
export const MoveStoppedReplacedDark: Story = { ...MoveStoppedReplaced, ...dark };

export const MoveStoppedReplacedRemoving: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, move, "Undo", true, {
      item: { in: "nest", path: "inbox/notes" },
      leftover: "work/notes",
      replaced: { in: "trash" },
    }),
  },
  play: says(
    "Undo didn’t finish",
    "The complete copy of “notes” is back in inbox, an incomplete copy is in work, and the item “notes” replaced is still in the trash.",
  ),
};
export const MoveStoppedReplacedRemovingDark: Story = { ...MoveStoppedReplacedRemoving, ...dark };

export const RenameStopped: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, rename, "Undo", false, {
      item: { in: "nest", path: "work/notes" },
    }),
  },
  play: says(
    "Undo failed",
    "The item is still called “notes” because the change back to “draft” stopped partway.",
  ),
};
export const RenameStoppedDark: Story = { ...RenameStopped, ...dark };

export const RenameStoppedCopying: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, rename, "Undo", false, {
      item: { in: "nest", path: "work/notes" },
      leftover: "work/draft",
    }),
  },
  play: says(
    "Undo didn’t finish",
    "The complete copy is still called “notes”, and “draft” is an incomplete copy.",
  ),
};
export const RenameStoppedCopyingDark: Story = { ...RenameStoppedCopying, ...dark };

export const RestoreStoppedReplaced: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, trash, "Undo", true, {
      item: { in: "trash" },
      replaced: { in: "trash" },
    }),
  },
  play: says(
    "Undo didn’t finish",
    "The original item in work went to trash, but “notes” is still in the trash.",
  ),
};
export const RestoreStoppedReplacedDark: Story = { ...RestoreStoppedReplaced, ...dark };

export const TrashStopped: Story = {
  args: {
    message: undoFailedText({ code: "incomplete" }, trash, "Undo", false, {
      item: { in: "trash" },
    }),
  },
  play: says("Undo failed", "“notes” is still in the trash because the restore stopped partway."),
};
export const TrashStoppedDark: Story = { ...TrashStopped, ...dark };

export const MoveChanged: Story = {
  args: { message: undoFailedText({ code: "changed" }, move, "Undo") },
  play: says(
    "Undo failed",
    "“notes” couldn’t be moved back to inbox because some files have changed since the move.",
  ),
};
export const MoveChangedDark: Story = { ...MoveChanged, ...dark };

export const RedoChanged: Story = {
  args: { message: undoFailedText({ code: "changed" }, move, "Redo") },
  play: says(
    "Redo failed",
    "“notes” couldn’t be moved to work because some files have changed since you moved it back to inbox.",
  ),
};
export const RedoChangedDark: Story = { ...RedoChanged, ...dark };

export const MoveItemGone: Story = {
  args: { message: undoFailedText({ code: "changed", cause: "item-gone" }, move, "Undo") },
  play: says("Undo failed", "“notes” couldn’t be moved back because it no longer exists."),
};
export const MoveItemGoneDark: Story = { ...MoveItemGone, ...dark };

export const MoveNameTaken: Story = {
  args: { message: undoFailedText({ code: "refused", cause: "name-taken" }, move, "Undo") },
  play: says(
    "Undo failed",
    "“notes” couldn’t be moved back to inbox because an item with that name already exists there.",
  ),
};
export const MoveNameTakenDark: Story = { ...MoveNameTaken, ...dark };

export const MoveEarlierUndo: Story = {
  args: { message: undoFailedText({ code: "unfinished", cause: "earlier-undo" }, move, "Undo") },
  play: says(
    "Couldn’t move “notes” back",
    "An earlier undo didn’t finish. Run nido recover, then try again.",
  ),
};
export const MoveEarlierUndoDark: Story = { ...MoveEarlierUndo, ...dark };

export const MoveEarlierUndoDamaged: Story = {
  args: {
    message: undoFailedText(
      {
        code: "unfinished",
        cause: "earlier-undo",
        damagedFile: ".nido/transactions/undos/01a2c7fc-2cdf-7523-ae9c-ba4b05b19cd1.json",
      },
      move,
      "Undo",
    ),
  },
  play: says(
    "Couldn’t move “notes” back",
    "An earlier undo’s file is damaged. Delete .nido/transactions/undos/01a2c7fc-2cdf-7523-ae9c-ba4b05b19cd1.json, then try again.",
  ),
};
export const MoveEarlierUndoDamagedDark: Story = { ...MoveEarlierUndoDamaged, ...dark };

export const TrashNoLongerThere: Story = {
  args: { message: undoFailedText({ code: "not-in-trash", cause: "restored" }, trash, "Undo") },
  play: says("Undo failed", "“notes” couldn’t be restored because it’s no longer in the trash."),
};
export const TrashNoLongerThereDark: Story = { ...TrashNoLongerThere, ...dark };

export const MoveUnconfirmed: Story = {
  args: { message: undoUnconfirmedText(move, "Undo", true) },
  play: says(
    "The app couldn’t tell if Undo worked",
    "The connection dropped, so check inbox and work to see if “notes” moved back.",
  ),
};
export const MoveUnconfirmedDark: Story = { ...MoveUnconfirmed, ...dark };
