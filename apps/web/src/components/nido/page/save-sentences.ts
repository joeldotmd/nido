import { PartialSave, type RetryWhen } from "../save-queue";
import { PageRefusal, PageSaveError, type RefusedBlock } from "./page-save";

/**
 * The failed-save toast's words. Every toast has the same title; the line under it says why, or
 * when the next try starts.
 */

/** The title of every failed-save toast. */
export const unableToSave = (name: string) => `Unable to save “${name}”`;

/** The line while the next try waits: "Trying again in 5 seconds.", or "1 second". */
export const tryingAgainIn = (seconds: number) =>
  `Trying again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;

/** The line while a try is on its way. */
export const TRYING_AGAIN = "Trying again…";

export const READ_ONLY = "This file is read-only.";
export const SAVE_ANYWAY = "Save anyway";
export const NOT_PERMITTED = "The server isn't allowed to change this file.";
/** Core's safety check refused a block: writing it would have changed other text. */
export const CHANGES_OTHER_TEXT = "Saving would have changed other parts of the file.";
/** Core refused a block whose edit no longer fits the file: someone else changed it meanwhile. */
export const EDITED_ELSEWHERE =
  "Another device, an agent or someone else edited this block at the same time.";
/** The same, for a table row both versions of which were kept. */
export const EDITED_ROW_ELSEWHERE =
  "Another device, an agent or someone else edited this row at the same time.";

/** The tag on a block Core's safety check refused. */
export const NOT_SAVED = "Not saved";
/** The tag on a block whose edit no longer fits the file. */
export const CONFLICT = "Conflict";

/** Both versions saved: the toast's title, its buttons, and the tags on the two blocks. */
export const BOTH_VERSIONS_SAVED = "Both versions saved";
export const KEEP_MY_EDIT = "Keep my edit";
/** Only the latest save can tell us whether both edits are still on the page. */
export function keptNotShown(count: number, onPage: boolean) {
  const title = count === 1 ? BOTH_VERSIONS_SAVED : `Both versions saved for ${count} edits`;
  const description =
    count === 1
      ? "Both edits are on the page. You can delete either one."
      : "The page includes both versions of each edit. You can delete the ones you don’t want.";
  return { title, description: onPage ? description : undefined };
}
export const KEEP_OTHER_EDIT = "Keep other edit";
export const MY_EDIT = "My edit";
export const OTHER_EDIT = "Other edit";

/** Why Core refused a block, in the words the toast and the block's tag tooltip use. */
export const refusalLine = (reason: RefusedBlock["reason"]) =>
  reason === "malformed" ? EDITED_ELSEWHERE : CHANGES_OTHER_TEXT;

/** The tag on a block Core refused. */
export const refusalTag = (reason: RefusedBlock["reason"]) =>
  reason === "malformed" ? CONFLICT : NOT_SAVED;

/** What a failed save says under the title, and whether it offers "Save anyway". */
export type SaveFailure =
  /** Tried again on a timer: the line counts down to the next try. */
  | { kind: "retrying" }
  /** Tried again on a timer, the line saying why instead of counting. */
  | { kind: "reason"; line: string }
  /** Not tried again until the Page changes or a save is asked for. */
  | { kind: "until-change"; line: string; saveAnyway: boolean }
  /**
   * The Page's file is gone: no toast and no retry. The text stays unsaved, for "Restore" on the
   * Page's red bar or for the file coming back.
   */
  | { kind: "missing" };

/** The failure `error` is, for the toast. */
export function saveFailure(error: unknown): SaveFailure {
  if (error instanceof PartialSave && error.reason instanceof PageRefusal) {
    const line = refusalLine(error.reason.refused[0]?.reason ?? "changes-other-text");
    return { kind: "until-change", line, saveAnyway: false };
  }
  if (error instanceof PageSaveError) {
    switch (error.answer.status) {
      case "read-only":
        return { kind: "until-change", line: READ_ONLY, saveAnyway: true };
      case "not-permitted":
        return { kind: "reason", line: NOT_PERMITTED };
      case "refused": {
        // Refused blocks this save couldn't leave out, or that kept refusing: sent again, Core
        // would answer the same, so they wait for a change or Ctrl/⌘+S. An edit Core can't write
        // fails the whole save and is tried again on the timer.
        const reasons = error.answer.refused.map((refusal) => refusal.reason);
        if (reasons.includes("cannot-write")) return { kind: "retrying" };
        const line = refusalLine(reasons[0] === "malformed" ? "malformed" : "changes-other-text");
        return { kind: "until-change", line, saveAnyway: false };
      }
      case "not-found":
        return { kind: "missing" };
      default:
        // A start text that doesn't match: tried again.
        return { kind: "retrying" };
    }
  }
  // The API down, the connection gone, an answer that wasn't expected.
  return { kind: "retrying" };
}

/** How the save queue tries a failure again: on its timer, unless waiting won't fix it. */
export function retryWhen(error: unknown): RetryWhen {
  const { kind } = saveFailure(error);
  return kind === "until-change" || kind === "missing" ? "on-change" : "timer";
}

/** The seconds to show until `retryAt`, rounded up, at least 1. */
export const secondsUntil = (retryAt: number, now: number) =>
  Math.max(1, Math.ceil((retryAt - now) / 1000));
