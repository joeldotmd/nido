import type { UnfinishedTransfers, UnreadableTransfer } from "@nido/core/move-review";
import { ApiError } from "@/api/api-client";
import type { ListedTransfer } from "@/api/transfer-queries";
import { baseName, parentPath } from "@/lib/nest-path";
import { reasonSentence } from "../reason-sentence";
import { renamed } from "./move-sentences";

// Toasts for unfinished moves show paths relative to the Nest root. `InlineCodeText` displays paths
// in backticks as code. Rename messages quote both names.

const code = (path: string) => `\`${path}\``;

/** Capitalize the first letter and add a final period if needed. Keep any path before the colon. */
const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1).replace(/\.$/, "")}.`;

/** What pressing the toast's button started: recovery finishes the transfer or undoes it. */
export type Recovery = "finish" | "clean-up";

export const recoveryOf = (transfer: ListedTransfer): Recovery =>
  transfer.recovery === "finish" ? "finish" : "clean-up";

const noun = (transfer: ListedTransfer) => (transfer.operation === "copy" ? "copy" : "move");

/** A move within one folder, which the page calls a rename and names by the names only. */
const isRename = ({ operation, sourcePath, targetPath }: ListedTransfer) =>
  operation === "move" && parentPath(sourcePath) === parentPath(targetPath);

const fromTo = ({ sourcePath, targetPath }: ListedTransfer) =>
  `from ${code(sourcePath)} to ${code(targetPath)}`;

/** A stopped transfer, waiting for its button. */
export function stoppedTitle(transfer: ListedTransfer): string {
  return transfer.recovery === "finish"
    ? `The ${noun(transfer)} ${fromTo(transfer)} didn't finish.`
    : `The ${noun(transfer)} ${fromTo(transfer)} stopped before copying finished. The original is still in place.`;
}

/** The stopped transfer's button: what recovery will do. */
export function actionLabel(transfer: ListedTransfer): string {
  if (transfer.recovery === "roll-back") return "Remove incomplete copy";
  return transfer.operation === "copy" ? "Finish copy" : "Finish move";
}

/**
 * A running transfer's title. After a press, it says what the press started. Otherwise the transfer
 * was running from before a reload, or from the CLI: "Moving", "Renaming" with the names only, or
 * "Copying".
 */
export function runningTitle(transfer: ListedTransfer, pressed: Recovery | null): string {
  if (pressed === "finish") return `Finishing the ${noun(transfer)} ${fromTo(transfer)}`;
  if (pressed === "clean-up") {
    return `Removing the incomplete copy at ${code(transfer.targetPath)}`;
  }
  const { sourcePath, targetPath } = transfer;
  if (transfer.operation === "copy") return `Copying ${code(sourcePath)} to ${code(targetPath)}`;
  return isRename(transfer)
    ? `Renaming “${baseName(sourcePath)}” to “${baseName(targetPath)}”`
    : `Moving ${code(sourcePath)} to ${code(targetPath)}`;
}

/** A transfer that finished: "Moved", "Renamed" with the names only, or "Copied". */
export function doneTitle(transfer: ListedTransfer): string {
  const { sourcePath, targetPath } = transfer;
  if (transfer.operation === "copy") return `Copied ${code(sourcePath)} to ${code(targetPath)}`;
  return isRename(transfer)
    ? renamed(sourcePath, targetPath)
    : `Moved ${code(sourcePath)} to ${code(targetPath)}`;
}

/** A transfer that stopped while copying, cleaned up. */
export const canceledTitle = (transfer: ListedTransfer) =>
  `${transfer.operation === "copy" ? "Copy" : "Move"} canceled. The original is still at ${code(transfer.sourcePath)}.`;

type RecoveryFailure = NonNullable<UnfinishedTransfers["transfers"][number]["error"]>;

/**
 * Show only the reason for a failed Finish or Remove incomplete copy action. The toast title
 * identifies the transfer and the button names the action.
 */
export function recoveryError(
  { message, systemCode }: Omit<RecoveryFailure, "code">,
  transfer: ListedTransfer,
): string {
  const finish = recoveryOf(transfer) === "finish";
  if (systemCode === "ENOSPC") return "The disk is full.";
  if (systemCode === "EACCES" || systemCode === "EPERM") {
    return `You don't have permission to ${finish ? `finish the ${noun(transfer)}` : "remove the incomplete copy"}.`;
  }
  if (message) return sentence(message);
  return finish
    ? `The ${noun(transfer)} couldn't be finished.`
    : "The incomplete copy couldn't be removed.";
}

/**
 * Why the API refused a press, or null to show nothing. A lost connection shows nothing because the
 * page's `ConnectionNotice` says so. A transfer already finished, or being finished, shows nothing
 * either: the list is read again and says which.
 */
export function pressError(error: unknown, transfer: ListedTransfer): string | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error.code === "transfer-not-found" || error.code === "transfer-running") return null;
    if (error.code === "move-running") return reasonSentence(error.message);
  }
  return recoveryError(
    { message: error instanceof Error ? error.message : String(error) },
    transfer,
  );
}

/** Use the path and reason to explain the problem without showing Core’s diagnostic message. */
export function unreadableLine({ path, reason }: UnreadableTransfer): string {
  const at = code(path);
  switch (reason) {
    case "not-allowed":
      return `You don't have permission to read the transfer record at ${at}.`;
    case "incomplete":
      return `The transfer record at ${at} appears to be incomplete.`;
    case "invalid":
      return `The transfer record at ${at} has an invalid format.`;
    case "other-transfer":
      return `The record at ${at} belongs to a different transfer.`;
    default:
      return `The transfer record at ${at} couldn't be read.`;
  }
}
