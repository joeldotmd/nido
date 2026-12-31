import type { FieldType, PageFieldChange, PageFieldSaveOutcome } from "@nido/core/fields-contract";
import { ApiError } from "@/api/api-client";
import { ResultUnknownError } from "@/api/page-field-queries";
import { hintFor } from "../properties/property-kinds";
import type { SaveResult } from "./use-item-saves";
import type { PropertyChangeAnswer } from "./use-property-changes";

// Notices say what failed, then why. Inline hints use one line without a period, except
// for a refused name.

/** The item and action in a notice, such as “Due” and “saved”. */
export type Attempt = {
  what: string;
  done: string;
  /** The page's title in a table. Left out when the reason names the page. */
  page?: string | null;
};
export const quoted = (name: string) => `“${name}”`;
export const saving = (name: string, page: string | null = null): Attempt => ({
  what: quoted(name),
  done: "saved",
  page,
});

const onPage = ({ page }: Attempt) => (page ? ` on ${quoted(page)}` : "");
export const couldnt = (attempt: Attempt) =>
  `${attempt.what} couldn't be ${attempt.done}${onPage(attempt)}.`;

export const UNCONFIRMED = "The server didn't confirm the save.";
/** The request was sent, but the result is unknown. */
export const unanswered = (attempt: Attempt) =>
  `${attempt.what} may not have been ${attempt.done}${onPage(attempt)}.\n${UNCONFIRMED}`;

const because = (attempt: Attempt, reason: string) => `${couldnt(attempt)}\n${reason}`;
const becauseOfPage = (attempt: Attempt, reason: string) =>
  because({ ...attempt, page: null }, reason);

/** The page or Collection being edited. A null title means the current page. */
export type Place = { kind: "page"; title: string | null } | { kind: "collection"; title: string };
const THIS_PAGE: Place = { kind: "page", title: null };

export const readOnlyReason = ({ title }: Place) =>
  `${title === null ? "This page's file" : `The file for ${quoted(title)}`} is set to read-only.`;
const notPermitted = ({ title }: Place) =>
  `You don't have permission to edit ${title === null ? "this page" : quoted(title)}.`;
const unreadable = ({ title }: Place) =>
  `Some properties ${title === null ? "on this page" : `in ${quoted(title)}`} couldn't be read.`;
const PROPERTY_CHANGED = "The property changed elsewhere.";
const CHOICE_CHANGED = "The choice changed elsewhere.";
const readOnlyPages = ({ length }: readonly string[]) =>
  length === 1
    ? "The file for one page is set to read-only."
    : `The files for ${length} pages are set to read-only.`;
const TRY_AGAIN = "Try again.";

/**
 * Return null on success. For a failed save, distinguish the page holding the value from the
 * Collection defining the property.
 */
export function fieldAnswerProblem(
  answer: PageFieldSaveOutcome,
  {
    name,
    type,
    path,
    page = THIS_PAGE,
    collection,
    added,
    attempt = saving(name, page.title),
  }: {
    name: string;
    type: FieldType | null;
    path: string;
    page?: Place;
    collection: string | null;
    /** The new choice that also needs to be added to the property. */
    added?: string;
    attempt?: Attempt;
  },
): string | null {
  switch (answer.status) {
    case "saved":
      return null;
    case "field-changed":
      return because(attempt, PROPERTY_CHANGED);
    case "read-only":
      // Adding a choice also updates the Collection file. Only that file may be read-only.
      if (
        collection === null ||
        answer.paths.some((each) => each === path || each === `${path}/page.md`)
      )
        return becauseOfPage(attempt, readOnlyReason(page));
      return because(
        added === undefined ? attempt : { what: quoted(added), done: "added" },
        readOnlyReason({ kind: "collection", title: collection }),
      );
    case "not-permitted":
      return becauseOfPage(attempt, notPermitted(page));
    case "refused":
      return (answer.reason === "doesnt-fit" && hintFor(type)) || couldnt(attempt);
    case "send-start-text":
    case "start-text-mismatch":
    case "changed-again":
      return because(attempt, TRY_AGAIN);
  }
}

export type ChoiceAction = "changed" | "renamed" | "deleted";
export const changingChoice = (choice: string, place: Place, done: ChoiceAction): Attempt => ({
  what: quoted(choice),
  done,
  page: place.kind === "page" ? place.title : null,
});

/**
 * Return null on success. A null answer means the choice is gone. `to` is the proposed name in a
 * rename. `place` identifies where the property is defined.
 */
export function choiceChangeProblem(
  answer: PropertyChangeAnswer,
  attempt: Attempt,
  { property, to }: { property: string; to: string },
  place: Place,
): string | null {
  switch (answer?.status) {
    case "saved":
      return null;
    case undefined:
      return because(attempt, CHOICE_CHANGED);
    case "read-only":
      return becauseOfPage(attempt, readOnlyReason(place));
    case "not-permitted":
      return becauseOfPage(attempt, notPermitted(place));
    case "items-read-only":
      return because(attempt, readOnlyPages(answer.paths));
    case "refused":
      switch (answer.reason) {
        case "name-taken":
          return `A choice named ${quoted(to)} already exists in ${quoted(property)}.`;
        case "no-such-choice":
        case "no-such-field":
          return because(attempt, CHOICE_CHANGED);
        case "choices":
          return because(attempt, `Keep at least one choice for ${quoted(property)}.`);
        default:
          return becauseOfPage(attempt, unreadable(place));
      }
    default:
      return because(attempt, TRY_AGAIN);
  }
}

/** Say what deleting `choice` does to the pages in `collection` that use it. */
export const deleteChoiceText = (choice: string, pages: number, collection: string): string =>
  `This will remove ${quoted(choice)} from ${pages === 1 ? "1 page" : `${pages} pages`} in ${quoted(collection)}.`;

/**
 * Describe the attempted change. Adding a type to an existing property changes its type.
 */
export function changing(name: string, made: PageFieldChange, isNew: boolean): Attempt {
  const what = quoted(name);
  switch (made.kind) {
    case "rename":
      return { what, done: "renamed" };
    case "remove":
      return { what, done: "deleted" };
    case "add":
      if (isNew) return { what, done: "added" };
      return { what: `The type of ${what}`, done: "changed" };
    case "type":
      return { what: `The type of ${what}`, done: "changed" };
    default:
      return { what, done: "changed" };
  }
}

/**
 * Return null on success. For additions and renames, `to` is the proposed name. `place` identifies
 * where the property is defined.
 */
export function propertyChangeProblem(
  answer: PropertyChangeAnswer,
  attempt: Attempt,
  to: string,
  place: Place,
): string | null {
  switch (answer?.status) {
    case "saved":
      return null;
    case undefined:
    case "field-changed":
      return because(attempt, PROPERTY_CHANGED);
    case "read-only":
      return because(attempt, readOnlyReason(place));
    case "not-permitted":
      return because(attempt, notPermitted(place));
    case "items-read-only":
      return because(attempt, readOnlyPages(answer.paths));
    case "refused":
      switch (answer.reason) {
        case "name-taken":
          return `A property named ${quoted(to)} already exists ${place.title === null ? "on this page" : `in ${quoted(place.title)}`}.`;
        case "not-a-field":
          return `${quoted(to)} is a reserved name.`;
        case "no-such-field":
        case "collection-field":
          return because(attempt, PROPERTY_CHANGED);
        default:
          return because(attempt, unreadable(place));
      }
    default:
      return because(attempt, TRY_AGAIN);
  }
}

/**
 * Leave connection errors to `ConnectionNotice`. Omit retry advice for requests the server refused.
 */
export function fieldRequestProblem(
  error: unknown,
  attempt: Attempt,
  place: Place = THIS_PAGE,
): string | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error instanceof ResultUnknownError) return unanswered(attempt);
    if (error.code === "not-found" || error.code === "item-gone") {
      const page = place.title === null ? "The page" : `The page ${quoted(place.title)}`;
      return becauseOfPage(
        attempt,
        `${place.kind === "collection" ? `The Collection ${quoted(place.title)}` : page} couldn't be found.`,
      );
    }
    if (error.kind === "refused" || error.kind === "not-found") return couldnt(attempt);
  }
  return because(attempt, TRY_AGAIN);
}

/** Turn a request error into a failed save result. */
export const failedSave = (
  ...failure: Parameters<typeof fieldRequestProblem>
): Extract<SaveResult, { saved: false }> => ({
  saved: false,
  problem: fieldRequestProblem(...failure),
  mayBeSaved: failure[0] instanceof ResultUnknownError,
});
