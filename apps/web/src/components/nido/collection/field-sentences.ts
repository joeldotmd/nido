import type { FieldType, PageFieldSaveOutcome } from "@nido/core/fields-contract";
import { ApiError } from "@/api/api-client";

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

const notSaved = (name: string) => `${name} wasn't saved. Try again.`;

/** Why Core didn't save the value of `name`; null when it did. */
export function fieldAnswerProblem(
  answer: PageFieldSaveOutcome,
  name: string,
  type: FieldType | null,
): string | null {
  switch (answer.status) {
    case "saved":
      return null;
    case "field-changed":
      return `${name} was changed elsewhere.`;
    case "read-only":
      return "This page is read-only.";
    case "not-permitted":
      return "You don't have permission to change this page.";
    case "refused":
      if (answer.reason !== "doesnt-fit") return "This property wasn't saved.";
      return (type === null ? undefined : EXAMPLES[type]) ?? notSaved(name);
    case "send-start-text":
    case "start-text-mismatch":
    case "changed-again":
      return notSaved(name);
  }
}

/** Null for a lost connection, which `ConnectionNotice` reports. */
export function fieldRequestProblem(error: unknown, name: string): string | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    if (error.code === "not-found" || error.code === "item-gone")
      return "This page was moved or deleted.";
  }
  return notSaved(name);
}
