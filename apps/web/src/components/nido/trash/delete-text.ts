import type { DeletePreview } from "@nido/core/content-contract";
import { TRASH_SHOW_LABELS, type TrashShow } from "@nido/core/trash-shows";
import { VERSION_HISTORY } from "@nido/core/trash-text";

/**
 * The confirmation quotes the item name and counts the contents of a nonempty folder. A page and
 * its contents count as one item. Include the version history notice when it applies.
 */
export function deleteQuestion(
  preview: Pick<DeletePreview, "name" | "kind" | "items" | "versionHistory">,
): string {
  const { name, kind, items, versionHistory } = preview;
  let what = `“${name}”`;
  if (kind === "container" && items !== null) {
    what = `the ${what} folder`;
    if (items === 1) what += " and the item inside it";
    else if (items > 1) what += ` and all ${items} items inside it`;
  }
  const line = `This will permanently delete ${what}.`;
  return versionHistory ? `${line} ${VERSION_HISTORY[versionHistory]}` : line;
}

/**
 * Use the count from the selected Trash tab. The dialog opens only when the tab has at least one
 * item.
 */
export function emptyTrashQuestion(items: number, show: TrashShow): string {
  if (show === "all") {
    return `This will permanently delete ${items === 1 ? "the only item" : `all ${items} items`} in the trash.`;
  }
  // Pages and Projects can list a folder because of one item inside it. Empty trash deletes the
  // entire folder.
  return `This will permanently delete ${items === 1 ? "the item" : `all ${items} items`} shown under “${TRASH_SHOW_LABELS[show]}” in the trash. This includes everything inside any listed folder.`;
}

/** "Deleted `inbox/boarding-pass.pdf`", after Delete. */
export function deletedText(path: string): string {
  return `Deleted \`${path}\``;
}

/** "Deleted 6 items from the trash", after "Empty trash". */
export function emptiedText(count: number): string {
  if (count === 0) return "No items were deleted.";
  return `Deleted ${count} ${count === 1 ? "item" : "items"} from the trash`;
}
