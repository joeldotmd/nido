import { ApiError } from "@/api/api-client";

// Use the API code to explain the error under the title. Keep paths and the “Unable to” prefix in
// the CLI message only. See “Error Messages” in `writing-style.md`.

/** Messages for errors the title field can explain. */
const TITLE_ERRORS: Readonly<Record<string, string>> = {
  "name-taken": "All the numbered folder names for this title are taken. Try a different title.",
  "reserved-name": "This name is reserved on Windows. Try a different title.",
  "no-name": "This title would leave the folder name empty. Try adding a letter or number.",
  "cant-edit": "The page title couldn't be updated.",
  "not-found": "This page couldn't be found.",
};

/** Use the saved page name when the title field is gone and the save fails. */
export const titleNotSaved = (name: string) =>
  `There was a problem saving the title for “${name}”.`;

/** Fallback for errors without a matching message. */
export const TITLE_NOT_SAVED = "Check the title and try again.";

export const toastFallback = "Reopen the page and check the title before trying again.";

/**
 * Return null when the server is unreachable so `ConnectionNotice` reports the problem only once.
 */
export function titleError(error: unknown, fallback = TITLE_NOT_SAVED): string | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    const message = error.code === null ? undefined : TITLE_ERRORS[error.code];
    if (message !== undefined) return message;
  }
  return fallback;
}
