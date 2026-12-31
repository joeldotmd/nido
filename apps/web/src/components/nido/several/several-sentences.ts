import type { DeletePreview } from "@nido/core/content-contract";
import { VERSION_HISTORY } from "@nido/core/trash-text";
import { parentPath } from "@/lib/nest-path";
import { folderText } from "../name-taken-text";
import type { OriginalChange } from "../undo/undo-sentences";

// Labels and messages for actions on several items. Wrap paths in backticks so `InlineCodeText`
// displays them as code.

/** The heading of the menu for several items. */
export const itemsText = (count: number) => (count === 1 ? "1 item" : `${count} items`);

/** The line above a sidebar list, and what screen readers hear as the selection changes. */
export const selectedText = (count: number) => `${count} selected`;

export const CLEAR_SELECTION = "Clear selection";

/** Added to a selected row, card or table row for screen readers. */
export const SELECTED = "Selected";

/** The box in the name question: this name and the `others` that are taken too. */
export const applyToAllText = (others: number) => `Apply to all ${others + 1}`;

export type SeveralKind = "move" | "trash" | "delete";

/** The toast while an action on several items is still running after 1s. */
export function runningText(kind: SeveralKind, count: number): string {
  switch (kind) {
    case "move":
      return `Moving ${itemsText(count)}`;
    case "trash":
      return `Moving ${itemsText(count)} to trash`;
    case "delete":
      return `Deleting ${itemsText(count)}`;
  }
}

/** The one folder all of `paths` are in, or null if they’re in different folders. */
function sharedFolder(paths: readonly string[]): string | null {
  const folders = new Set(paths.map(parentPath));
  const [folder] = folders;
  return folders.size === 1 && folder !== undefined ? folder : null;
}

/** What several changes did, and what reversing them does. The changes are all of one kind. */
export function severalTexts(changes: readonly OriginalChange[]): { done: string; undone: string } {
  const count = itemsText(changes.length);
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

const NOT_DONE = {
  move: "moved",
  trash: "moved to trash",
  delete: "deleted",
} as const satisfies Record<SeveralKind, string>;

/**
 * Name the item that stopped the action, say whether others were left, and give the reason on its
 * own line. `reason` is null when the connection dropped, which the page already reports.
 */
export function stoppedText(
  kind: SeveralKind,
  name: string,
  left: number,
  reason: string | null,
): string {
  const done = NOT_DONE[kind];
  const rest =
    left === 0
      ? ""
      : `, so the ${left === 1 ? "last item wasn’t" : `other ${left} weren’t`} either`;
  const first = `“${name}” couldn’t be ${done}${rest}.`;
  return reason === null ? first : `${first}\n${reason}`;
}

/** Say how many items go for good, whether folders take their contents along, and the history. */
export function deleteSeveralQuestion(
  previews: readonly Pick<DeletePreview, "kind" | "items" | "versionHistory">[],
): string {
  const isFull = previews.some(({ kind, items }) => kind === "container" && (items ?? 0) > 0);
  const inside = isFull ? ", including everything inside any folders" : "";
  const history = new Set(previews.flatMap(({ versionHistory }) => versionHistory ?? []));
  return [
    `This will permanently delete ${itemsText(previews.length)}${inside}.`,
    ...[...history].map((kind) => VERSION_HISTORY[kind]),
  ].join(" ");
}

export const deletedSeveralText = (count: number) => `Deleted ${itemsText(count)}`;
