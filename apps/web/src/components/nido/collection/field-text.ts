import type {
  FieldType,
  FieldValue,
  FrontmatterValue,
  PageField,
} from "@nido/core/fields-contract";

// A property's value as text: as a cell shows it, as a cell's input starts, and back from what was
// typed. Core checks everything typed here but numbers, whose text isn't a number until it's read.

const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const moment = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

/** A date, or a date and time on the reader's clock; as written when the browser can't read it. */
function dateText(written: string): string {
  const date = new Date(written);
  if (Number.isNaN(date.getTime())) return written;
  return /^\d{4}-\d{2}-\d{2}$/u.test(written) ? day.format(date) : moment.format(date);
}

/** What a cell's input starts with: the value as the file has it. */
export function typedText(value: FieldValue): string {
  switch (value.kind) {
    case "empty":
      return "";
    case "text":
      return value.text;
    case "number":
      return String(value.number);
    case "checkbox":
      return String(value.checked);
    case "date":
      return value.date;
    case "date-time":
      return value.dateTime;
    case "date-range":
      return value.end === null ? value.start : `${value.start}/${value.end}`;
    case "choice":
      return value.choice;
    case "choices":
      return value.choices.join(", ");
    case "url":
      return value.url;
    case "email":
      return value.email;
    case "phone":
      return value.phone;
    case "written":
      return typeof value.written === "string" ? value.written : JSON.stringify(value.written);
  }
}

/** A value in words, as a cell shows it: a date as "Jan 9, 2027". */
export function fieldText(value: FieldValue): string {
  switch (value.kind) {
    case "date":
      return dateText(value.date);
    case "date-time":
      return dateText(value.dateTime);
    case "date-range":
      return value.end === null
        ? dateText(value.start)
        : `${dateText(value.start)} – ${dateText(value.end)}`;
    default:
      return typedText(value);
  }
}

/**
 * Whether the value came too large to show or change. `cut` is the whole answer's, so this is also
 * true for a value that's only near the limit: any value that doesn't fit its property's type, and
 * any property that came without its type.
 */
export const isTooLarge = (cut: boolean | undefined, { definition, value }: PageField): boolean =>
  cut === true && (value.kind === "written" || definition === null);

/**
 * The choices in a multi-choice value: its text items when the list also has empty ones. Null when
 * it has anything else, which saving these choices would lose or rewrite.
 */
function choicesIn(value: FieldValue): string[] | null {
  if (value.kind === "choices") return value.choices;
  if (value.kind !== "written") return [];
  const { written } = value;
  // Core reads any other text as a choice.
  if (typeof written === "string" && written.trim() === "") return [];
  if (!Array.isArray(written)) return null;
  const choices = new Set<string>();
  for (const item of written) {
    if (item === null) continue;
    if (typeof item !== "string") return null;
    if (item.trim() !== "") choices.add(item);
  }
  return [...choices];
}

/** The choices a value has, to start picking from. */
export const choicesOf = (value: FieldValue): string[] =>
  value.kind === "choice" ? [value.choice] : (choicesIn(value) ?? []);

const isList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((each) => typeof each === "string");

/**
 * For untyped properties, leave objects and lists containing non-text values read-only. The API
 * can't save them. Do the same for a multi-choice value that picking a choice would lose part of.
 */
export const canBeEdited = (type: FieldType | null, value: FieldValue): boolean => {
  if (value.kind !== "written") return true;
  if (type === "multi-choice") return choicesIn(value) !== null;
  return type !== null || typeof value.written !== "object" || isList(value.written);
};

type ReadText = { value: FrontmatterValue | null } | { problem: string };

/** Show this message when a date is incomplete. */
export const UNFINISHED_DATE = "Enter a date, such as 2027-01-15.";

/**
 * Match the date and time formats Core writes without quotes. `isDate` also checks that the
 * calendar day exists.
 */
const DATE =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/u;
function isDate(text: string): boolean {
  const day = DATE.exec(text)?.[1];
  if (day === undefined) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

/**
 * Return the value to save, null to clear the field, or a validation error. For untyped properties,
 * use `saved` to interpret the input.
 */
export function readFieldText(
  type: FieldType | null,
  typed: string,
  saved: FieldValue = { kind: "empty" },
): ReadText {
  const text = typed.trim();
  if (text === "") return { value: null };
  if (type === "number") return readNumber(text);
  if (type !== null || saved.kind !== "written") return { value: text };
  const { written } = saved;
  switch (typeof written) {
    case "number":
      return readNumber(text);
    case "boolean": {
      const word = text.toLowerCase();
      return word === "true" || word === "false"
        ? { value: word === "true" }
        : { problem: "Enter true or false." };
    }
    case "object":
      return readList(text);
    default:
      if (!isDate(String(written)) || !DATE.test(text)) return { value: text };
      // Save dates as dates so the writer doesn't put quotes around them.
      return isDate(text) ? { value: { date: text } } : { problem: UNFINISHED_DATE };
  }
}

const readNumber = (text: string): ReadText =>
  /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/iu.test(text) && Number.isFinite(Number(text))
    ? { value: Number(text) }
    : { problem: "Enter a number, such as 1200." };

function readList(text: string): ReadText {
  try {
    const value: unknown = JSON.parse(text);
    if (isList(value)) return { value };
  } catch {
    // Use the same message for invalid JSON and lists containing non-text values.
  }
  return { problem: 'Enter a list of text values, such as ["forms", "urgent"].' };
}
