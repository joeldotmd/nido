import { ApiError } from "@/api/api-client";

// Use the API code to explain the error under the title. Keep paths and the “Unable to” prefix in
// the CLI message only. See “Error Messages” in `writing-style.md`.

/** Messages for errors the title field can explain. */
const TITLE_ERRORS: Readonly<Record<string, string>> = {
  "name-taken": "All the numbered folder names for this title are taken. Try a different title.",
  "reserved-name": "This name is reserved on Windows. Try a different title.",
  "move-failed": "The folder couldn't be renamed. Check the page title before trying again.",
  "no-name": "This title would leave the folder name empty. Try adding a letter or number.",
  "cant-edit": "The page title couldn't be updated.",
  "item-gone": "This page couldn't be found.",
  "not-found": "This page couldn't be found.",
};

/** Use the saved page name when the title field is gone and the save fails. */
export const titleNotSaved = (name: string) =>
  `There was a problem saving the title for “${name}”.`;

/** Fallback for errors without a matching message. */
export const TITLE_NOT_SAVED = "Check the title and try again.";

/** Leaving the field won’t resubmit a rejected title. Pressing Enter will. */
export const TITLE_REFUSED = "Check the title, then press Enter to try again.";

/** Fallback when the title field has closed and the error gives no specific reason. */
export const TOAST_FALLBACK = "Reopen the page and check the title before trying again.";

/**
 * The server is unreachable and the field has closed, so the notice tells the person where to check
 * the title.
 */
export const TOAST_OFFLINE = "When you're back online, reopen the page and check its title.";

/**
 * After a failed folder rename, the toast explains how to check the title once the field has
 * closed.
 */
const TOAST_MOVE_FAILED =
  "The folder couldn't be renamed. Reopen the page and check its title before trying again.";

/** The reserved name comes from the API. It can differ from the page title. */
const reservedName = (folderName: string) =>
  `\`${folderName}\` is a reserved name on Windows. Try a different title.`;

/**
 * The place where the error appears determines whether the person can still edit the title or needs
 * to reopen the page.
 */
export type TitlePlace = "field" | "cell" | "closed";

/** Treat a response below 500 as a refusal so leaving the field won’t send the same title again. */
export const isRefused = (error: unknown) =>
  error instanceof ApiError && error.status !== null && error.status < 500;

/**
 * Return null when the server is unreachable so `ConnectionNotice` reports the problem only once.
 */
export function titleError(error: unknown, place: TitlePlace = "field"): string | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error.code === "move-failed" && place === "closed") return TOAST_MOVE_FAILED;
    const folderName = error.details?.folderName;
    if (error.code === "reserved-name" && folderName !== undefined) return reservedName(folderName);
    const message = error.code === null ? undefined : TITLE_ERRORS[error.code];
    if (message !== undefined) return message;
    if (place === "field" && isRefused(error)) return TITLE_REFUSED;
  }
  return place === "closed" ? TOAST_FALLBACK : TITLE_NOT_SAVED;
}
