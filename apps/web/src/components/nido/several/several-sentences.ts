import type { DeletePreview } from "@nido/core/content-contract";
import { VERSION_HISTORY } from "@nido/core/trash-text";
import { parentPath } from "@/lib/nest-path";
import { folderText } from "../name-taken-text";
import { restores, type OriginalChange, type UndoLabel } from "../undo/undo-sentences";

// Labels and messages for actions on several items. Wrap paths in backticks so `InlineCodeText`
// displays them as code.

/** The heading of the menu for several items. */
export const itemsText = (count: number) => (count === 1 ? "1 item" : `${count} items`);

/** The line above a sidebar list, and what screen readers hear as the selection changes. */
export const selectedText = (count: number) => `${count} selected`;

export const CLEAR_SELECTION = "Clear selection";

/** Tell screen readers when a sidebar row, card, or table row is selected. */
export const SELECTED = "Selected";

/** Count the current name conflict and the `others` covered by the same choice. */
export const applyToAllText = (others: number) =>
  others === 1 ? "Apply to both name conflicts" : `Apply to all ${others + 1} name conflicts`;

/** Show the number of items being checked before the Delete dialog opens. */
export const checkingText = (count: number) => `Checking ${itemsText(count)}`;

export type SeveralKind = "move" | "copy" | "trash" | "delete";

/** Show progress if the action is still running after 1s. */
export function runningText(kind: SeveralKind, count: number): string {
  switch (kind) {
    case "move":
      return `Moving ${itemsText(count)}`;
    case "copy":
      return `Copying ${itemsText(count)}`;
    case "trash":
      return `Moving ${itemsText(count)} to trash`;
    case "delete":
      return `Deleting ${itemsText(count)}`;
  }
}

/** Return the shared parent folder, or `null` if the paths have different parents. */
function sharedFolder(paths: readonly string[]): string | null {
  const folders = new Set(paths.map(parentPath));
  const [folder] = folders;
  return folders.size === 1 && folder !== undefined ? folder : null;
}

/**
 * Build the messages for moving or copying several items to a folder, or moving them to trash, and
 * for undoing the action.
 */
export function severalTexts(changes: readonly OriginalChange[]): { done: string; undone: string } {
  const count = itemsText(changes.length);
  const copies = changes.flatMap((change) => (change.kind === "copy" ? [change] : []));
  if (copies.length > 0) {
    const folder = sharedFolder(copies.map(({ path }) => path));
    const to = folder === null ? "" : ` to ${folderText(folder, copies[0]?.nestName ?? "")}`;
    return { done: `Copied ${count}${to}`, undone: `Moved ${count} to trash` };
  }
  const moves = changes.flatMap((change) => ("path" in change ? [] : [change]));
  if (moves.length === 0) {
    return { done: `Moved ${count} to trash`, undone: `Restored ${count}` };
  }
  const nestName = moves[0]?.nestName ?? "";
  const text = (folder: string | null) =>
    folder === null
      ? `Moved ${count} back to their original folders`
      : `Moved ${count} to ${folderText(folder, nestName)}`;
  return {
    done: text(sharedFolder(moves.map((move) => move.to))),
    undone: text(sharedFolder(moves.map((move) => move.from))),
  };
}

/** Describe only the items skipped after the action stopped. */
function leftText(kind: SeveralKind, left: number): string {
  if (left === 0) return "";
  if (kind === "delete") {
    return left === 1
      ? " The last item wasn’t deleted either."
      : ` The remaining ${left} items weren’t deleted.`;
  }
  if (kind === "copy") {
    return left === 1
      ? " The last item wasn’t copied."
      : ` The remaining ${left} items weren’t copied.`;
  }
  return left === 1
    ? " The last item stayed where it was."
    : ` The remaining ${left} items stayed where they were.`;
}

/** Describe the items skipped when Undo or Redo of a group stopped. */
export function undoLeftText(change: OriginalChange, label: UndoLabel, left: number): string {
  if ("path" in change && restores(change.kind, label)) {
    if (left === 0) return "";
    return left === 1
      ? "The last item stayed in the trash."
      : `The remaining ${left} items stayed in the trash.`;
  }
  return leftText("move", left).trim();
}

const NOT_DONE = {
  move: "moved",
  copy: "copied",
  trash: "moved to trash",
  delete: "deleted",
} as const satisfies Record<SeveralKind, string>;

/**
 * Name the item that failed and count only the items after it. Put the reason on a separate line
 * when available. The page reports connection loss separately.
 */
export function stoppedText(
  kind: SeveralKind,
  name: string,
  left: number,
  reason: string | null,
): string {
  const first = `“${name}” couldn’t be ${NOT_DONE[kind]}.${leftText(kind, left)}`;
  return reason === null ? first : `${first}\n${reason}`;
}

const CHECK = {
  move: (name) => `Check whether “${name}” moved.`,
  copy: (name) => `Check whether “${name}” was copied.`,
  trash: (name) => `Check the trash for “${name}”.`,
  delete: (name) => `Check whether “${name}” was deleted.`,
} as const satisfies Record<SeveralKind, (name: string) => string>;

/** When the result is unknown, tell the user what to check. */
export const unknownText = (kind: SeveralKind, name: string, left: number) =>
  `The connection dropped. ${CHECK[kind](name)}${leftText(kind, left)}`;

/** If any preview fails, the confirmation dialog never opens and nothing is deleted. */
export const nothingDeletedText = (reason: string) => `Nothing was deleted.\n${reason}`;

/** Include the item count, any folder contents, and what happens to earlier versions. */
export function deleteSeveralQuestion(
  previews: readonly Pick<DeletePreview, "path" | "name" | "kind" | "items" | "versionHistory">[],
): string {
  const isFull = previews.some(({ kind, items }) => kind === "container" && (items ?? 0) > 0);
  const inside = isFull ? " and everything in the folders you selected" : "";
  const line = `This will permanently delete ${itemsText(previews.length)}${inside}.`;
  const history = historyText(previews);
  return history === null ? line : `${line} ${history}`;
}

/**
 * Group paths by whether their version history will be deleted or kept. Shorten each list
 * separately so the dialog fits on a phone.
 */
function historyText(
  previews: readonly Pick<DeletePreview, "path" | "name" | "versionHistory">[],
): string | null {
  const paths = (history: DeletePreview["versionHistory"]) =>
    previews
      .filter(({ versionHistory }) => versionHistory === history)
      .map(({ path, name }) => `\`${path ?? name}\``);
  const deleted = paths("deleted-too");
  const kept = paths("kept");
  if (deleted.length === 0) return kept.length === 0 ? null : VERSION_HISTORY.kept;
  const lost = `The version history for ${someOf(deleted)} will also be deleted.`;
  return kept.length === 0
    ? lost
    : `${lost} You can still find earlier versions of ${someOf(kept)} in this Nest’s version history.`;
}

const LIST = new Intl.ListFormat("en");

/** The number of paths to show in an abbreviated list. */
const NAMED = 3;

function someOf(paths: readonly string[]): string {
  // Show all four paths when only one would be left unnamed.
  if (paths.length <= NAMED + 1) return LIST.format(paths);
  return LIST.format([...paths.slice(0, NAMED), `${paths.length - NAMED} more items`]);
}

export const deletedSeveralText = (count: number) => `Deleted ${itemsText(count)}`;
