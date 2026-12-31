import type { ItemSummary } from "@nido/core/content-contract";
import type { TransferProgressReport } from "@nido/core/move-review";
import { toast } from "@nido/ui";
import { InlineCodeText } from "../InlineCodeText";
import { moved, renamed, type MoveError } from "./move-sentences";
import { MoveProgress } from "./MoveProgress";

// A rename's or move's one toast, updated in place: its progress, then that it's done or why it
// stopped. An open item's move shows the same toast, so one rename or move never shows two. Clear
// `actionProps` explicitly. Omitting it would keep the previous move’s Undo button.

export const SLOW_PREVIEW_TOAST =
  "Checking the Nest's links. Big folders can take a minute or two.";

/** The toast's ID for a rename or move of `item`. */
export const renameToastId = (item: Pick<ItemSummary, "id" | "path">) =>
  `moved-${item.id ?? item.path}`;

export const WAITING_TOAST = "Waiting for other changes to finish.";

/** Show this while a move or rename waits for earlier changes or for open pages to save. */
export const showWaiting = (id: string) =>
  toast.add({
    id,
    title: WAITING_TOAST,
    description: undefined,
    timeout: 0,
    actionProps: undefined,
  });

const CHECKING_TOAST_ID = "rename-checking";

/**
 * Says Core is still checking the new name, or the move's new place. A move's check shows in the
 * move's own toast (`id`), which its progress or end then takes over.
 */
export const showChecking = (id: string = CHECKING_TOAST_ID) =>
  toast.add({
    id,
    title: SLOW_PREVIEW_TOAST,
    description: undefined,
    timeout: undefined,
    actionProps: undefined,
  });

/** Core has answered, or the field has closed: the toast that said it was checking goes. */
export const closeChecking = () => toast.close(CHECKING_TOAST_ID);

/**
 * The rename or move running: the bar, named `label` for screen readers, and the step's line. It
 * stays until it's updated.
 */
export function showProgress(
  id: string,
  progress: TransferProgressReport | null,
  label: "Rename" | "Move" | "Copy" = "Rename",
) {
  toast.add({
    id,
    title: undefined,
    description: <MoveProgress progress={progress} label={label} />,
    timeout: 0,
    actionProps: undefined,
  });
}

/** Show both names when the rename succeeds. */
export function showRenamed(id: string, from: string, to: string) {
  toast.add({
    id,
    title: renamed(from, to),
    description: undefined,
    timeout: undefined,
    actionProps: undefined,
  });
}

/** "Moved `resources/notes.txt` to `archive/notes.txt`". */
export function showMoved(id: string, from: string, to: string) {
  toast.add({
    id,
    title: <InlineCodeText message={moved(from, to)} />,
    description: undefined,
    timeout: undefined,
    actionProps: undefined,
  });
}

/** Why the rename or move stopped once its field or dialog had closed, one sentence a line. */
export function showStopped(id: string, error: MoveError) {
  toast.add({
    id,
    title: error.message.split("\n").map((line) => (
      <span key={line} className="block">
        <InlineCodeText message={line} />
      </span>
    )),
    description: undefined,
    timeout: undefined,
    actionProps: undefined,
  });
}
