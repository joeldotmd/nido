import type { DeletePreview } from "@nido/core/content-contract";
import { deleteQuestionText } from "@nido/core/trash-text";

/** The Delete question's text, with the item's name in quotes: Core's shared words. */
export function deleteQuestion(
  preview: Pick<DeletePreview, "name" | "kind" | "items" | "versionHistory">,
): string {
  return deleteQuestionText(`“${preview.name}”`, preview);
}

/** "Deleted `inbox/boarding-pass.pdf`", after Delete. */
export function deletedText(path: string): string {
  return `Deleted \`${path}\``;
}

/** "Deleted 6 items from the trash", after "Empty trash". */
export function emptiedText(count: number): string {
  return `Deleted ${count} ${count === 1 ? "item" : "items"} from the trash`;
}
