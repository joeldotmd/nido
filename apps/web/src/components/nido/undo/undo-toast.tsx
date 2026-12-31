import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@nido/ui";
import { whenReachable } from "@/api/api-connection";
import { refreshAfterMove } from "@/api/title-queries";
import { runUndo, type UndoContact } from "@/api/undo-queries";
import { InlineCodeText } from "../InlineCodeText";
import { inLine } from "../move/change-line";
import { noteMove, type Moved } from "../move/moves-here";
import { followShownNest } from "./shown-nest";
import { undoButtonOptions } from "./undo-button";
import {
  undoFailedText,
  undoFailureStays,
  undoingText,
  undoNotReceivedText,
  undoOfflineText,
  undoUnconfirmedText,
  type OriginalChange,
  type UndoFailure,
  type UndoLabel,
  type UndoMessage,
} from "./undo-sentences";

/** Delay in milliseconds before the toast shows progress. */
export const SLOW_UNDO_MS = 1000;

/** A completed change and the information needed to undo it from its toast. */
export type UndoableChange = {
  nestId: string;
  changeId: string;
  /** Reuse this ID for progress, errors, and the result. */
  toastId: string;
  /** The current message and the one to show after reversing the change. */
  text: string;
  undoneText: string;
  /** Keep the original names and paths so each message can identify the item on its own. */
  original: OriginalChange;
  /** Close the replaced item’s trash message when the undo restores it. */
  replacedToastId?: string;
  /** Undo also needs to restore the item that Replace moved to trash. */
  replaced?: boolean;
  /**
   * Return true if the caller handled the failure and the toast should close without showing an
   * error.
   */
  onFailed?(error: UndoFailure): boolean;
};

/** Undo swaps the original paths. Redo follows the original move. */
const goes = ({ from, to }: Moved, label: UndoLabel): Moved =>
  label === "Undo" ? { from: to, to: from } : { from, to };

/** Offers Undo or Redo for 10s. */
export function showUndoable(
  client: QueryClient,
  change: UndoableChange,
  label: UndoLabel = "Undo",
) {
  toast.add({
    id: change.toastId,
    title: <InlineCodeText message={change.text} />,
    description: undefined,
    ...undoButtonOptions({ label, press: () => void undoFromToast(client, change, label) }),
  });
}

/**
 * Replace the previous message and remove its button. Set `stays` to keep the toast open until
 * dismissed.
 */
export function showUndoMessage(
  toastId: string,
  { title, description }: UndoMessage,
  stays: boolean,
  onClose?: () => void,
) {
  toast.add({
    id: toastId,
    title,
    description: description && <InlineCodeText message={description} />,
    timeout: stays ? 0 : undefined,
    actionProps: undefined,
    onClose,
  });
}

/**
 * Swap the original message and its reverse on success. The first step alone can be misleading
 * because redoing a move with Replace can start by moving an item to the trash. Keep this handler
 * independent of the view that opened the toast.
 */
export async function undoFromToast(
  client: QueryClient,
  change: UndoableChange,
  label: UndoLabel,
): Promise<void> {
  const { nestId, toastId, original } = change;
  toast.close(toastId);
  // Record the reverse move before sending the request. The open item can return to its old path
  // before the response arrives.
  const forget = original.kind === "move" ? noteMove(nestId, goes(original, label)) : undefined;
  const nest = followShownNest(() => toast.close(toastId));
  let closed = false;
  const say = (message: UndoMessage, stays: boolean) => {
    if (!nest.isShown()) return;
    showUndoMessage(toastId, message, stays, () => (closed = true));
  };
  // Wait one second before showing progress so a brief outage doesn’t flash a message. Closing the
  // progress message still lets the final result appear.
  let contact: UndoContact = "live";
  let lost = false;
  let dropped = false;
  let isSlow = false;
  const sayProgress = () => {
    if (!isSlow || closed) return;
    say(
      contact === "live"
        ? { title: undoingText(label) }
        : undoOfflineText(original, label, contact),
      true,
    );
  };
  const slow = setTimeout(() => {
    isSlow = true;
    sayProgress();
  }, SLOW_UNDO_MS);
  // Queue Undo behind earlier changes in this window that can affect the same files.
  const end = await inLine(nestId, () =>
    runUndo(nestId, change.changeId, (next) => {
      contact = next;
      lost ||= next !== "live";
      dropped ||= next === "dropped";
      sayProgress();
    }),
  );
  clearTimeout(slow);
  nest.stop();
  // Wait for the API before refreshing. A failed refresh would replace the open page and sidebar
  // with a connection error.
  whenReachable(() => refreshAfterMove(client, nestId));
  if (end.state !== "complete") {
    forget?.();
    if (end.state === "failed") {
      if (nest.isShown() && change.onFailed?.(end.error)) {
        toast.close(toastId);
        return;
      }
      const why = undoFailedText(end.error, original, label, change.replaced, end.places);
      // After an outage, keep the error visible in case the person stepped away.
      say(why, lost || undoFailureStays(end.error));
      return;
    }
    const message =
      end.state === "not-received"
        ? undoNotReceivedText(original, label)
        : undoUnconfirmedText(original, label, dropped, end.places);
    say(message, true);
    return;
  }
  if (change.replacedToastId !== undefined) toast.close(change.replacedToastId);
  if (!nest.isShown()) return;
  showUndoable(
    client,
    {
      nestId,
      toastId,
      changeId: end.id,
      text: change.undoneText,
      undoneText: change.text,
      original,
      replaced: change.replaced,
    },
    label === "Undo" ? "Redo" : "Undo",
  );
}
