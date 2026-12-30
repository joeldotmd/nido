import type {
  CollectionChangeOutcome,
  FieldType,
  PageFieldSaveOutcome,
} from "@nido/core/fields-contract";
import { ApiError } from "@/api/api-client";
import { ResultUnknownError } from "@/api/page-field-queries";
import type { SaveResult } from "./use-item-saves";
import type { PropertyChangeAnswer } from "./use-property-changes";

// Why a property's value wasn't saved, for the line under its cell or a toast: short sentences
// with no "Unable to" (`writing-style.md`, "Error Messages").

/** What a value of each type looks like, for one that doesn't fit. Any text fits the others. */
const EXAMPLES: Partial<Record<FieldType, string>> = {
  number: "Enter a number, such as 1200.",
  date: "Enter a date, such as 2027-01-15.",
  "date-time": "Enter a date and time, such as 2027-01-15T14:30.",
  "date-range": "Separate the start and end dates with a slash, as in 2027-01-15/2027-01-20.",
  url: "Enter a full link, such as https://example.com.",
  email: "Enter an email address, such as name@example.com.",
  phone: "Enter a phone number, such as +1 555 0100.",
};

/** Says a change wasn't saved, and to try again unless that can't help. */
type NotSaved = (name: string, retry?: boolean) => string;
const orTryAgain = (sentence: string, retry: boolean) =>
  retry ? `${sentence} Try again.` : sentence;

export const notSaved: NotSaved = (name, retry = true) =>
  orTryAgain(`“${name}” wasn't saved.`, retry);

/** Why a change to `choice` failed when there's no more to say. */
export const choiceNotSaved: NotSaved = (choice, retry = true) =>
  orTryAgain(`Changes to “${choice}” weren't saved.`, retry);

/** A refused value, with no more to say. */
export const VALUE_REFUSED = "This property wasn't saved.";

/** For a change to `name` that was sent without learning its result. */
export const maybeNotSaved = (name: string) => `The change to “${name}” may not have been saved.`;

/** Why Core didn't save the value of `name` in the page at `path`; null when it did. */
export function fieldAnswerProblem(
  answer: PageFieldSaveOutcome,
  name: string,
  type: FieldType | null,
  path: string,
): string | null {
  switch (answer.status) {
    case "saved":
      return null;
    case "field-changed":
      return `“${name}” was changed elsewhere.`;
    case "read-only":
      // Adding a new choice also writes the Collection's page, which may be the only read-only one.
      return answer.paths.some((each) => each === path || each === `${path}/page.md`)
        ? "This page is read-only."
        : "This page's Collection is read-only.";
    case "not-permitted":
      return "You don't have permission to change this page.";
    case "refused":
      if (answer.reason !== "doesnt-fit") return VALUE_REFUSED;
      return (type === null ? undefined : EXAMPLES[type]) ?? notSaved(name, false);
    case "send-start-text":
    case "start-text-mismatch":
    case "changed-again":
      return notSaved(name);
  }
}

/** Why a change to `choice` wasn't saved: `status` null when it's gone. Null when it was. */
export function choiceChangeProblem(
  status: CollectionChangeOutcome["status"] | null,
  choice: string,
  owner: "collection" | "page",
): string | null {
  const place = owner === "collection" ? "Collection" : "page";
  switch (status) {
    case "saved":
      return null;
    case null:
      return `“${choice}” changed elsewhere.`;
    case "read-only":
      return `This ${place} is read-only.`;
    case "not-permitted":
      return `You don't have permission to change this ${place}.`;
    case "refused":
      return `The properties ${owner === "collection" ? "in" : "on"} this ${place} can't be updated safely.`;
    default:
      return choiceNotSaved(choice);
  }
}

/**
 * Why a change to the property `name` wasn't saved, null when it was. `to` is its new name, or its
 * name when it's being added; `collection` the title of the Collection that defines it, null for the
 * page itself.
 */
export function propertyChangeProblem(
  answer: PropertyChangeAnswer,
  name: string,
  to: string,
  collection: string | null,
): string | null {
  const place = collection === null ? "This page" : `“${collection}”`;
  switch (answer?.status) {
    case "saved":
      return null;
    case undefined:
    case "field-changed":
      return `“${name}” was changed elsewhere.`;
    case "read-only":
      return `${place} is read-only.`;
    case "not-permitted":
      return `You don't have permission to change ${collection === null ? "this page" : place}.`;
    case "items-read-only": {
      const { length } = answer.paths;
      return length === 1
        ? `A page in ${place} is read-only.`
        : `${length} pages in ${place} are read-only.`;
    }
    case "refused":
      switch (answer.reason) {
        case "name-taken":
          return `${place} already has a property named “${to}”.`;
        case "not-a-field":
          return `“${to}” is a reserved name. Try another name.`;
        case "no-such-field":
        case "collection-field":
          return `“${name}” was changed elsewhere.`;
        default:
          return `The properties ${collection === null ? "on this page" : "in this Collection"} can't be updated safely.`;
      }
    default:
      return notSaved(name);
  }
}

/**
 * Null for a lost connection, which `ConnectionNotice` reports. `otherwise` is for an error with no
 * reason of its own, and `place` what the change was sent to. A request the server rejects would be
 * rejected again.
 */
export function fieldRequestProblem(
  error: unknown,
  name: string,
  otherwise = notSaved,
  place: "page" | "collection" = "page",
): string | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error instanceof ResultUnknownError) return maybeNotSaved(name);
    if (error.code === "not-found" || error.code === "item-gone")
      return `This ${place === "collection" ? "Collection" : "page"} was moved or deleted.`;
    return otherwise(name, error.kind !== "refused" && error.kind !== "not-found");
  }
  return otherwise(name);
}

/** The result of a save whose request failed with `error` (`fieldRequestProblem`). */
export const failedSave = (
  ...failure: Parameters<typeof fieldRequestProblem>
): Extract<SaveResult, { saved: false }> => ({
  saved: false,
  problem: fieldRequestProblem(...failure),
  mayBeSaved: failure[0] instanceof ResultUnknownError,
});
