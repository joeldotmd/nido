import { toast } from "@nido/ui";
import type { TrashedItem } from "@/api/api-guards";
import { InlineCodeText } from "../InlineCodeText";
import { undoButtonOptions } from "../undo/undo-button";

/** "Moved `inbox/boarding-pass.pdf` to trash". */
export function trashedText(path: string): string {
  return `Moved \`${path}\` to trash`;
}

/** The toast's ID for the message about `entry`, so one entry never shows two. */
export const trashedToastId = (entry: Pick<TrashedItem, "id">) => `trashed-${entry.id}`;

/**
 * "Moved `inbox/boarding-pass.pdf` to trash", with Undo, for 10 seconds. Undo closes the message
 * and calls `undo`, which restores the entry. Omit `undo` when another message already offers to
 * restore the item. The toast then uses the default timeout and has no button.
 */
export function showTrashed(entry: TrashedItem, undo?: () => void) {
  const id = trashedToastId(entry);
  toast.add({
    id,
    title: <InlineCodeText message={trashedText(entry.path)} />,
    description: undefined,
    ...undoButtonOptions(
      undo && {
        label: "Undo",
        press: () => {
          toast.close(id);
          undo();
        },
      },
    ),
  });
}
