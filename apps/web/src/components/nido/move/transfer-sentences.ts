import type { UnreadableTransfer } from "@nido/core/move-review";
import { ApiError } from "@/api/api-client";
import type { ListedTransfer } from "@/api/transfer-queries";
import { baseName, parentPath } from "@/lib/nest-path";
import { renamed } from "./move-sentences";

// The sentences of the unfinished moves' toasts. Paths are from the Nest's top, in backticks, which
// `InlineCodeText` shows as code.

const code = (path: string) => `\`${path}\``;

/** Core's message, as the end of a sentence: no full stop of its own. */
const reason = (message: string) => message.replace(/\.$/, "");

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
    ? `A ${noun(transfer)} ${fromTo(transfer)} didn't finish.`
    : `A ${noun(transfer)} ${fromTo(transfer)} stopped while copying. Nothing was removed.`;
}

/** The stopped transfer's button: what recovery will do. */
export function actionLabel(transfer: ListedTransfer): string {
  if (transfer.recovery === "roll-back") return "Clean up";
  return transfer.operation === "copy" ? "Finish copy" : "Finish move";
}

/**
 * A running transfer's title. After a press, it says what the press started. Otherwise the transfer
 * was running from before a reload, or from the CLI: "Moving", "Renaming" with the names only, or
 * "Copying".
 */
export function runningTitle(transfer: ListedTransfer, pressed: Recovery | null): string {
  if (pressed === "finish") return `Finishing the ${noun(transfer)} ${fromTo(transfer)}`;
  if (pressed === "clean-up") return `Cleaning up the ${noun(transfer)} ${fromTo(transfer)}`;
  const { sourcePath, targetPath } = transfer;
  if (transfer.operation === "copy") return `Copying ${code(sourcePath)} to ${code(targetPath)}`;
  return isRename(transfer)
    ? `Renaming ${code(baseName(sourcePath))} to ${code(baseName(targetPath))}`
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
  `${transfer.operation === "copy" ? "Copy" : "Move"} canceled. ${code(transfer.sourcePath)} was left at its original location.`;

/** Why finishing or cleaning up didn't work, from the API's answer or from Core. */
export const recoveryError = (transfer: ListedTransfer, message: string) =>
  `Unable to ${transfer.recovery === "finish" ? "finish" : "clean up"} the ${noun(transfer)}: ${reason(message)}.`;

/**
 * Why the API refused a press, or null to show nothing. A lost connection shows nothing because the
 * page's `ConnectionNotice` says so. A transfer already finished, or being finished, shows nothing
 * either: the list is read again and says which. Another move running gets the API's own sentence.
 */
export function pressError(error: unknown, transfer: ListedTransfer): string | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error.code === "transfer-not-found" || error.code === "transfer-running") return null;
    // Already a whole sentence: "Unable to move: another move is running in this Nest."
    if (error.code === "move-running") return error.message;
  }
  return recoveryError(transfer, error instanceof Error ? error.message : String(error));
}

/** The CLI's line for a record that can't be read: the reason's first line, no full stop. */
export const unreadableLine = ({ id, path, message }: UnreadableTransfer) =>
  `Unable to read transfer ${id} (${code(path)}): ${message.split("\n")[0] ?? ""}`;
