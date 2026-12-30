// A field's definition, as a Collection writes it under `nido.collection.fields`, or a page in
// no Collection under `nido.fields`:
//
//   status:
//     type: status
//     choices:
//       - {name: Not started, group: to-do}
//     show: always
//
// Reading never writes: a definition that can't be read is left out with an issue, and the file
// stays as it is.

import { isPlainObject } from "../../settings/settings-evaluate.js";
import type { ReadLimit } from "./read-limit.js";
import type { Spelling } from "./spelling.js";

/** Field types Core can read. */
export type FieldType =
  | "text"
  | "number"
  | "checkbox"
  | "date"
  | "date-time"
  | "date-range"
  | "single-choice"
  | "multi-choice"
  | "status"
  | "url"
  | "email"
  | "phone";
export const FIELD_TYPES: readonly FieldType[] = [
  "text",
  "number",
  "checkbox",
  "date",
  "date-time",
  "date-range",
  "single-choice",
  "multi-choice",
  "status",
  "url",
  "email",
  "phone",
];

/** Each status is in one of these, so Nido knows which items are finished. */
export type StatusGroup = "to-do" | "in-progress" | "done";
export const STATUS_GROUPS: readonly StatusGroup[] = ["to-do", "in-progress", "done"];

/** "Always show" or "Always hide"; null shows the field when it has a value. */
export type FieldShow = "always" | "never";

export interface FieldChoice {
  name: string;
  /** A status's group; null for a choice of a single or multi choice field. */
  group: StatusGroup | null;
  color: string | null;
}

export interface FieldDefinition {
  name: string;
  type: FieldType;
  /** In the order they're written; empty for a field without choices. */
  choices: FieldChoice[];
  show: FieldShow | null;
}

/** Something in a page's fields that can't be read, in a plain sentence. */
export interface FieldIssue {
  kind: "field" | "view";
  /** The field or view it's about, when it has a name. */
  name: string | null;
  message: string;
  /** Set when the view can open by skipping a setting. The app hides this warning. */
  viewOpens?: true;
}

export const fieldIssue = (name: string | null, message: string): FieldIssue => ({
  kind: "field",
  name,
  message,
});

/**
 * Keys at the top of a page's frontmatter that are never fields. A map, so a field named like a
 * member every object has, such as `constructor`, isn't found here.
 */
const NOT_FIELDS = new Map([
  ["title", "`title` is the page's title, so it can't be a field."],
  ["nido", "`nido` is Nido's own block, so it can't be a field."],
]);

export const isField = (name: string) => !NOT_FIELDS.has(name);

export const choiceTypes: ReadonlySet<FieldType> = new Set([
  "single-choice",
  "multi-choice",
  "status",
]);

const isFieldType = (value: unknown): value is FieldType =>
  FIELD_TYPES.some((type) => type === value);

const isStatusGroup = (value: unknown): value is StatusGroup =>
  STATUS_GROUPS.some((group) => group === value);

const orList = new Intl.ListFormat("en", { type: "disjunction" });

/** `items` as "a, b, or c". */
export const anyOf = (items: readonly string[]) => orList.format(items);

const andList = new Intl.ListFormat("en", { type: "conjunction" });

/** `items` as "a, b, and c". */
export const allOf = (items: readonly string[]) => andList.format(items);

/** `names` in backticks, as "`a`, `b`, or `c`". */
export const anyOfCode = (names: readonly string[]) => anyOf(names.map((name) => `\`${name}\``));

export const groupList = anyOfCode(STATUS_GROUPS);

export const UNKNOWN_SCHEMA =
  "The page's `nido:` block isn't `schema: nido.page.v1`, so its fields aren't read.";

/**
 * The `nido:` block of a page's parsed frontmatter `data`, or null without one. A block under
 * another schema is one Nido doesn't know, so what it means is left unread: `known` is false.
 */
export function nidoBlock(
  data: unknown,
): { block: Record<string, unknown>; known: boolean } | null {
  if (!isPlainObject(data) || !Object.hasOwn(data, "nido") || !isPlainObject(data.nido)) {
    return null;
  }
  return { block: data.nido, known: data.nido.schema === "nido.page.v1" };
}

/** Whether `value` is a date as `2027-01-15`, and one the calendar has. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** A choice's name, or null for a value that can't be one. `Spelling` gives a number's own text. */
export function choiceName(value: unknown): string | null {
  if (typeof value === "string") return value.trim() === "" ? null : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function readChoices(
  field: string,
  type: FieldType,
  written: unknown,
  spelling: Spelling,
  limit: ReadLimit,
  issues: FieldIssue[],
) {
  const choices: FieldChoice[] = [];
  const names = new Set<string>();
  if (written === undefined || written === null) return choices;
  if (!Array.isArray(written)) {
    issues.push(fieldIssue(field, `The field \`${field}\` has \`choices\` that aren't a list.`));
    return choices;
  }
  for (const choice of written) {
    if (!limit.take()) break;
    if (!isPlainObject(choice)) {
      issues.push(
        fieldIssue(field, `The field \`${field}\` has a choice that isn't \`{name: …}\`.`),
      );
      continue;
    }
    const name = choiceName(spelling.text(choice, "name"));
    if (!limit.take(name, choice.color)) break;
    if (name === null) {
      issues.push(fieldIssue(field, `The field \`${field}\` has a choice with no name.`));
      continue;
    }
    let group: StatusGroup | null = null;
    if (type === "status") {
      if (!isStatusGroup(choice.group)) {
        issues.push(
          fieldIssue(
            field,
            choice.group === undefined || choice.group === null
              ? `The status ${name} in \`${field}\` has no group: ${groupList}.`
              : `The status ${name} in \`${field}\` has ${spelling.setting(choice, "group")}, which isn't ${groupList}.`,
          ),
        );
        continue;
      }
      group = choice.group;
    }
    if (names.has(name)) {
      issues.push(
        fieldIssue(
          field,
          `The field \`${field}\` has the choice ${name} twice; the first is kept.`,
        ),
      );
      continue;
    }
    const color = typeof choice.color === "string" ? choice.color : null;
    names.add(name);
    choices.push({ name, group, color });
  }
  return choices;
}

function readShow(
  field: string,
  definition: Record<string, unknown>,
  spelling: Spelling,
  issues: FieldIssue[],
): FieldShow | null {
  const { show: written } = definition;
  if (written === "always" || written === "never") return written;
  if (written !== undefined && written !== null) {
    const text = spelling.text(definition, "show");
    const has =
      text === null ? `${spelling.shown(definition, "show")} as its \`show\`` : `\`show: ${text}\``;
    issues.push(
      fieldIssue(field, `The field \`${field}\` has ${has}, which isn't \`always\` or \`never\`.`),
    );
  }
  return null;
}

/**
 * The fields defined in `written`, a `fields:` value, in the order they're written. `owner` names
 * where they are in the issue for a `fields:` that isn't fields by name. Stops once `limit` is
 * reached.
 */
export function readFieldDefinitions(
  written: unknown,
  owner: "Collection" | "page",
  spelling: Spelling,
  limit: ReadLimit,
): { fields: FieldDefinition[]; issues: FieldIssue[] } {
  const fields: FieldDefinition[] = [];
  const issues: FieldIssue[] = [];
  if (written === undefined || written === null) return { fields, issues };
  if (!isPlainObject(written)) {
    issues.push(fieldIssue(null, `The ${owner}'s \`fields\` aren't a list of fields by name.`));
    return { fields, issues };
  }
  for (const [name, definition] of Object.entries(written)) {
    if (!limit.take(name)) break;
    const notField = NOT_FIELDS.get(name);
    if (notField !== undefined) {
      issues.push(fieldIssue(name, notField));
      continue;
    }
    if (!isPlainObject(definition)) {
      issues.push(
        fieldIssue(
          name,
          `The field \`${name}\` isn't a list of settings, such as \`{type: number}\`.`,
        ),
      );
      continue;
    }
    const { type } = definition;
    if (!isFieldType(type)) {
      issues.push(
        fieldIssue(
          name,
          type === undefined || type === null
            ? `The field \`${name}\` has no type.`
            : `The field \`${name}\` has ${spelling.setting(definition, "type")}, which Nido can't read yet.`,
        ),
      );
      continue;
    }
    const choices = choiceTypes.has(type)
      ? readChoices(name, type, definition.choices, spelling, limit, issues)
      : [];
    // A field with only some of its choices would call the others unlisted.
    if (limit.reached) break;
    if (type === "status" && choices.length === 0) {
      issues.push(fieldIssue(name, `The field \`${name}\` has no statuses.`));
      continue;
    }
    fields.push({ name, type, choices, show: readShow(name, definition, spelling, issues) });
  }
  return { fields, issues };
}

// Accept dates and times such as `2027-01-15T14:30`. Seconds, fractional seconds and a time zone
// are optional. A space can replace `T`.
const DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})[T ]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/u;

/** Check both the time format and whether the calendar date exists. */
export function isDateTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const day = DATE_TIME.exec(value)?.[1];
  return day !== undefined && isCalendarDate(day);
}

/** Return the calendar day as written, without converting time zones. */
export const calendarDay = (value: string) => value.slice(0, 10);

/**
 * Build a sort key from the written date and time, ignoring the time zone.
 * A date sorts before times on that day. Missing seconds count as zero,
 * and zeros at the end of a fraction don't count.
 */
export function momentOf(value: string): string {
  const time = /^.{10}[T ](\d{2}:\d{2})(:\d{2})?(\.\d+)?/u.exec(value);
  if (time === null) return calendarDay(value);
  const [, minute, second = ":00", fraction = ""] = time;
  return `${calendarDay(value)}T${minute}${second}${fraction.replace(/\.?0+$/u, "")}`;
}

// Capture the date, time and UTC offset separately.
const ZONED =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(?:Z|([+-])(\d{2}):(\d{2}))$/u;

/** Return milliseconds since the Unix epoch, or null if the time has no zone. */
function instantOf(value: string): number | null {
  const parts = ZONED.exec(value);
  if (parts === null) return null;
  const [
    ,
    year,
    month,
    day,
    hour,
    minute,
    second = "0",
    fraction = "0",
    sign,
    zoneHour,
    zoneMinute,
  ] = parts;
  const offset = (Number(zoneHour ?? 0) * 60 + Number(zoneMinute ?? 0)) * (sign === "-" ? -1 : 1);
  const local = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );
  return local + (Number(second) + Number(fraction)) * 1000 - offset * 60_000;
}

/**
 * Compare instants when both ends specify a time zone.
 * Otherwise compare the dates and times as written.
 */
function endsFirst(start: string, end: string): boolean {
  const [from, to] = [instantOf(start), instantOf(end)];
  return from !== null && to !== null ? to < from : momentOf(end) < momentOf(start);
}

/**
 * Check whether the end comes before the start. Compare times only when both dates include a time.
 */
export function isBefore(end: string, start: string): boolean {
  return isCalendarDate(start) || isCalendarDate(end)
    ? calendarDay(end) < calendarDay(start)
    : endsFirst(start, end);
}

/**
 * Read a start alone or a range such as `2027-01-15/2027-01-20`.
 * Both ends must include times or both must omit them.
 * Return `ends-first` for a reversed range and null for invalid input.
 */
export function readDateRange(
  value: unknown,
): { start: string; end: string | null } | "ends-first" | null {
  if (typeof value !== "string") return null;
  const parts = value.split("/");
  const [start = "", end] = parts;
  const date = isCalendarDate(start);
  if (parts.length > 2 || !(date || isDateTime(start))) return null;
  if (end === undefined) return { start, end: null };
  if (date ? !isCalendarDate(end) : !isDateTime(end)) return null;
  return endsFirst(start, end) ? "ends-first" : { start, end };
}

// Reject oversized email addresses and phone numbers before checking their format.
const EMAIL_LENGTH = 254;
const PHONE_LENGTH = 64;

/** Check the email address format, for example `name@example.com`. */
export const isEmail = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= EMAIL_LENGTH &&
  /^[^\s@]+@[^\s@]+\.[^\s@.][^\s@]*$/u.test(value);

/** Accept common phone number formatting and optional extensions such as `x 12` or `ext. 12`. */
export const isPhone = (value: string) =>
  value.length <= PHONE_LENGTH && /^\+?[\d ().-]*\d[\d ().-]*(?:(?:x|ext\.?) *\d+)?$/iu.test(value);
