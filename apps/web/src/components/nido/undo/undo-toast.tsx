import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@nido/ui";
import { whenReachable } from "@/api/api-connection";
import { refreshAfterMove } from "@/api/title-queries";
import { runUndo, type UndoContact, type UndoEnd } from "@/api/undo-queries";
import { InlineCodeText } from "../InlineCodeText";
import { inLine } from "../move/change-line";
import { noteMove, type Moved } from "../move/moves-here";
import { followShownNest } from "./shown-nest";
import { undoButtonOptions } from "./undo-button";
import { addStep, removeStep } from "./undo-list";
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

/** The toast button and the keyboard shortcut share this record of a completed change. */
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
  /** Run after each successful Undo or Redo of this change. */
  onDone?(label: UndoLabel): void;
  /**
   * Return `null` to show the error. Otherwise, close the toast and let the handler resolve the
   * failure, for example by asking about a name conflict. Resolve to `true` only if the change was
   * reversed.
   */
  onFailed?(error: UndoFailure): Promise<boolean> | null;
};

/** Undo swaps the original paths. Redo follows the original move. */
const goes = ({ from, to }: Moved, label: UndoLabel): Moved =>
  label === "Undo" ? { from: to, to: from } : { from, to };

/** Keep the step available if the request never arrived or the user needs to sign in. */
const canTryAgain = (end: UndoEnd) =>
  end.state === "not-received" || (end.state === "failed" && end.error.code === "not-signed-in");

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
    ...undoButtonOptions({ label, press: () => void undoChange(client, change, label) }),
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
 * Use the saved messages in reverse order on success. The first step alone can be misleading
 * because Redo with Replace can start by moving an item to trash. Move the reversed change to the
 * opposite list. Remove a failed step unless the request never arrived or the user needs to sign
 * in. The original view can unmount before this finishes. Pass `at` to set the reversed change’s
 * position in the other list. Otherwise it goes first. Return whether the change was reversed.
 */
export async function undoChange(
  client: QueryClient,
  change: UndoableChange,
  label: UndoLabel,
  at?: number,
): Promise<boolean> {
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
  const reverse: UndoLabel = label === "Undo" ? "Redo" : "Undo";
  // Wait for earlier changes in this Nest and update the history before the next queued change
  // starts.
  const { end, reversed } = await inLine(
    nestId,
    async () => {
      const end = await runUndo(nestId, change.changeId, (next) => {
        contact = next;
        lost ||= next !== "live";
        dropped ||= next === "dropped";
        sayProgress();
      });
      if (!canTryAgain(end)) removeStep(change);
      if (end.state !== "complete") return { end, reversed: null };
      const reversed: UndoableChange = {
        nestId,
        toastId,
        changeId: end.id,
        text: change.undoneText,
        undoneText: change.text,
        original,
        replaced: change.replaced,
        onDone: change.onDone,
      };
      addStep(reversed, reverse, at);
      return { end, reversed };
    },
    true,
  );
  clearTimeout(slow);
  nest.stop();
  // Wait for the API before refreshing. A failed refresh would replace the open page and sidebar
  // with a connection error.
  whenReachable(() => refreshAfterMove(client, nestId));
  if (end.state !== "complete") {
    forget?.();
    if (end.state === "failed") {
      const handled = nest.isShown() ? change.onFailed?.(end.error) : null;
      if (handled) {
        toast.close(toastId);
        return handled;
      }
      const why = undoFailedText(end.error, original, label, change.replaced, end.places);
      // After an outage, keep the error visible in case the person stepped away.
      say(why, lost || undoFailureStays(end.error));
      return false;
    }
    const message =
      end.state === "not-received"
        ? undoNotReceivedText(original, label)
        : undoUnconfirmedText(original, label, dropped, end.places);
    say(message, true);
    return false;
  }
  change.onDone?.(label);
  if (change.replacedToastId !== undefined) toast.close(change.replacedToastId);
  if (reversed && nest.isShown()) showUndoable(client, reversed, reverse);
  return true;
}
