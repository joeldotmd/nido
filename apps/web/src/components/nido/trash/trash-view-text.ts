import type { TrashRetention } from "@nido/core/setting-choices";
import { trashRetentionLine as coreRetentionLine } from "@nido/core/trash-text";
import { trashEmptyText as coreEmptyText, type TrashShow } from "@nido/core/trash-shows";

// Keep the Web app’s wording here so the CLI can keep using Core’s messages.

/** Use the selected filter’s empty message even if other entries are still in the trash. */
export function trashEmptyText(show: TrashShow): { title: string; body: string } {
  const text = coreEmptyText(show);
  return show === "projects" ? { ...text, title: "No projects in the trash" } : text;
}

/** The Trash's first line. */
export const trashRetentionLine = (retention: TrashRetention) =>
  retention === "never"
    ? "Items stay in the trash until you restore or permanently delete them."
    : coreRetentionLine(retention);
