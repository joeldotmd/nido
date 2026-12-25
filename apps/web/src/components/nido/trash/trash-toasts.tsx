import { toast } from "@nido/ui";
import type { TrashedItem } from "@/api/api-guards";
import { InlineCodeText } from "../InlineCodeText";

/** How long the message with Undo stays, in milliseconds; Nido's other messages keep theirs. */
export const UNDO_TOAST_MS = 10_000;

/** "Moved `inbox/boarding-pass.pdf` to trash". */
export function trashedText(path: string): string {
  return `Moved \`${path}\` to trash`;
}

/** The toast's ID for the message about `entry`, so one entry never shows two. */
export const trashedToastId = (entry: Pick<TrashedItem, "id">) => `trashed-${entry.id}`;

/**
 * "Moved `inbox/boarding-pass.pdf` to trash", with Undo, for 10 seconds. Undo closes the message
 * and calls `undo`, which restores the entry.
 */
export function showTrashed(entry: TrashedItem, undo: () => void) {
  const id = trashedToastId(entry);
  toast.add({
    id,
    title: <InlineCodeText message={trashedText(entry.path)} />,
    description: undefined,
    timeout: UNDO_TOAST_MS,
    actionProps: {
      children: "Undo",
      onClick: () => {
        toast.close(id);
        undo();
      },
    },
  });
}
