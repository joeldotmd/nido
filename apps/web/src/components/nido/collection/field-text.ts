import type { FieldType, FieldValue, PageField } from "@nido/core/fields-contract";

// A property's value as text: as the file has it, as a cell shows it, and as its input starts
// (`read-typed.ts` reads it back).

const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const moment = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const momentDay = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const momentTime = new Intl.DateTimeFormat("en-US", { timeStyle: "short" });

/**
 * A date, or a date and time on the reader's clock, or only its `part`; as written when the browser
 * can't read it.
 */
export function dateText(written: string, part?: "day" | "time"): string {
  const date = new Date(written);
  if (Number.isNaN(date.getTime())) return written;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(written)) return day.format(date);
  return (part === "day" ? momentDay : part === "time" ? momentTime : moment).format(date);
}

/** The value as the file has it. */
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
    case "written":
      return typeof value.written === "string" && isDate(value.written)
        ? dateText(value.written)
        : typedText(value);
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

/** A date the file can hold without quotes, with or without a time. */
const DATE =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/u;
/** Whether `text` is such a date, on a day that exists. */
export function isDate(text: string): boolean {
  const day = DATE.exec(text)?.[1];
  if (day === undefined) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

/** What's wrong with a written date range whose ends are both dates; null when that isn't known. */
export function rangeProblem(written: unknown): "ends-first" | "mixed" | null {
  if (typeof written !== "string") return null;
  const [start = "", end = "", ...rest] = written.split("/");
  if (rest.length > 0 || !isDate(start) || !isDate(end)) return null;
  if (start.includes(":") !== end.includes(":")) return "mixed";
  // As Core does: moments when both ends have a time zone, else what's written.
  const zoned = OFFSET.test(start) && OFFSET.test(end);
  const at = (text: string) =>
    Date.parse(zoned || !text.includes(":") ? text : `${text.replace(OFFSET, "")}Z`);
  return at(end) < at(start) ? "ends-first" : null;
}
/** The time zone that ends a written time. */
export const OFFSET = /(?:Z|[+-]\d{2}:\d{2})$/u;
