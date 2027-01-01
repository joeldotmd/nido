import type { FieldType, FieldValue } from "@nido/core/fields-contract";
import { localDay } from "@/api/collection-queries";
import { dateText, isDate, OFFSET, rangeProblem, typedText } from "../collection/field-text";
import { HINTS, TIME_HINT } from "./property-kinds";
import { typedDay, typedMoment, typedRange, typedTime } from "./typed-day";

// Convert between saved dates and the text in the editor's fields.

export type DateType = "date" | "date-time" | "date-range";
export const isDateType = (type: FieldType | null): type is DateType =>
  type === "date" || type === "date-time" || type === "date-range";

/** For a date alone, the second field stays empty. */
export type DateTexts = readonly [string, string];

/** A field of the editor: its label, and its whole name where the label is there twice. */
export type DateField = { label: string; name: string; time?: true };

const FIELDS: Record<DateType, readonly DateField[]> = {
  date: [],
  "date-time": [
    { label: "Date", name: "Date" },
    { label: "Time", name: "Time", time: true },
  ],
  "date-range": [
    { label: "Start", name: "Start" },
    { label: "End", name: "End" },
  ],
};
const TIMED_RANGE: readonly DateField[] = [
  { label: "Start", name: "Start" },
  { label: "Time", name: "Start time", time: true },
  { label: "End", name: "End" },
  { label: "Time", name: "End time", time: true },
];

/** Whether a range has times, which get their own fields. */
const hasTimes = (value: FieldValue) =>
  value.kind === "date-range" && `${value.start}${value.end ?? ""}`.includes(":");

/**
 * The editor's fields for `saved` and what each starts with. A single date field uses the property
 * name as its label.
 */
export function dateFields(
  type: DateType,
  saved: FieldValue,
): { fields: readonly DateField[]; texts: readonly string[] } {
  if (saved.kind !== "date-range" || !hasTimes(saved))
    return { fields: FIELDS[type], texts: dateTexts(type, saved) };
  const { start, end } = saved;
  return {
    fields: TIMED_RANGE,
    texts: [start, end].flatMap((each) =>
      each === null
        ? ["", ""]
        : [dateText(each, "day"), each.includes(":") ? dateText(each, "time") : ""],
    ),
  };
}

/** `readDates` for the texts of `dateFields`; `at` is the field that's wrong. */
export function readDateFields(
  type: DateType,
  texts: readonly string[],
  saved: FieldValue,
): { value: string | null } | { problem: string; at: number } {
  if (!hasTimes(saved)) return readDates(type, [texts[0] ?? "", texts[1] ?? ""], saved);
  const [start = "", startTime = "", end = "", endTime = ""] = texts.map((text) => text.trim());
  const before = dateFields(type, saved).texts;
  const today = localDay(new Date());
  const whole: string[] = [];
  for (const [day, time, at] of [
    [start, startTime, 0],
    [end, endTime, 2],
  ] as const) {
    if (time === "") whole.push(day);
    else if (typedDay(day, today) !== null) {
      const typed = `${day}, ${/^\d+$/u.test(time) ? (typedTime(time) ?? time) : time}`;
      if (typedMoment(typed, today) === null) return { problem: TIME_HINT, at: at + 1 };
      whole.push(typed);
    } else if (typedRange(day, today) !== null && time === before[at + 1]) {
      // The date's field also takes a date and time or the whole range, over a time left as it was.
      whole.push(day);
    } else return { problem: HINTS.date, at };
  }
  const read = readDates(type, [whole[0] ?? "", whole[1] ?? ""], saved);
  if ("value" in read) return read;
  return read.problem === RANGE_HINTS.mixed
    ? { ...read, at: startTime === "" ? 1 : 3 }
    : { ...read, at: read.at * 2 };
}

/**
 * Fill the fields from the saved value. If parsing fails, show the original text in the first
 * field.
 */
export function dateTexts(type: DateType, value: FieldValue): DateTexts {
  const written = typedText(value);
  if (type === "date-range") {
    const [start = "", end, ...more] = written.split("/");
    if (more.length === 0 && isDate(start) && (end === undefined || isDate(end)))
      return [dateText(start), end === undefined ? "" : dateText(end)];
  } else if (isDate(written)) {
    return type === "date-time" && written.includes(":")
      ? [dateText(written, "day"), dateText(written, "time")]
      : [dateText(written), ""];
  }
  return [written, ""];
}

/** Format the value for display, keeping invalid text visible. */
export const shownDates = (type: DateType, value: FieldValue): string =>
  dateTexts(type, value)
    .filter((text) => text !== "")
    .join(type === "date-range" ? " – " : ", ");

/** Read a date, date and time, or range from the file. */
export function dateValue(type: DateType, written: string): FieldValue {
  if (type === "date") return { kind: "date", date: written };
  if (type === "date-time") return { kind: "date-time", dateTime: written };
  const [start = "", end = null] = written.split("/");
  return { kind: "date-range", start, end };
}

type ReadDates = { value: string | null } | { problem: string; at: 0 | 1 };

/**
 * Return the value to save, null to clear it, or an error and the field to correct. If the second
 * field is empty or unchanged, accept a complete date and time or range in the first. `saved` is the
 * value when editing began.
 */
export function readDates(type: DateType, texts: DateTexts, saved: FieldValue): ReadDates {
  const [first, second] = [texts[0].trim(), texts[1].trim()];
  if (first === "" && second === "") return { value: null };
  const today = localDay(new Date());
  const isWhole = second === "" || second === dateTexts(type, saved)[1];
  if (type === "date-range") return readRange(first, second, isWhole, today, saved);
  const day = typedDay(first, today);
  if (type === "date") return day === null ? { problem: HINTS.date, at: 0 } : { value: day };
  const before = saved.kind === "date-time" ? saved.dateTime : null;
  const whole = isWhole ? typedMoment(first, today) : null;
  if (whole !== null) return { value: momentLike(before, whole) };
  if (day === null) return { problem: HINTS.date, at: 0 };
  const time = typedTime(second);
  const moment = time === null ? typedMoment(`${day} ${second}`, today) : `${day}T${time}`;
  return moment === null ? { problem: TIME_HINT, at: 1 } : { value: momentLike(before, moment) };
}

function readRange(
  first: string,
  second: string,
  isWhole: boolean,
  today: string,
  saved: FieldValue,
): ReadDates {
  const alone = typedRange(first, today);
  const range =
    second === "" || (isWhole && alone !== null && alone.end !== null)
      ? alone
      : typedRange(`${first} – ${second}`, today);
  if (range === null) return { problem: HINTS.date, at: alone?.end === null ? 1 : 0 };
  const before = saved.kind === "date-range" ? saved : { start: null, end: null };
  const start = momentLike(before.start, range.start);
  if (range.end === null) return { value: start };
  // A new end time inherits the start's time zone. Leave out the start's seconds.
  const like = before.end ?? before.start?.replace(SECONDS, "$1") ?? null;
  const value = `${start}/${momentLike(like, range.end)}`;
  const problem = rangeProblem(value);
  return problem === null ? { value } : { problem: RANGE_HINTS[problem], at: 1 };
}

const RANGE_HINTS = {
  "ends-first": "The end comes before the start",
  mixed: "Add a time to both dates or neither",
} as const;

/** Capture the date and time through minutes, then the seconds and any fraction. */
const SECONDS = /^(.{16})(:\d{2}(?:\.\d+)?)/u;

/**
 * Keep dates as entered. For a local time, preserve the saved offset, separator and any seconds the
 * editor didn't show.
 */
export function momentLike(saved: string | null, moment: string): string {
  if (saved === null || !moment.includes(":") || OFFSET.test(moment)) return moment;
  if (saved.includes(":") && typedMoment(dateText(saved), "") === moment) return saved;
  const seconds = SECONDS.exec(moment)?.[2] ?? SECONDS.exec(saved)?.[2] ?? "";
  const zone = OFFSET.exec(saved)?.[0] ?? "";
  const at = zone === "" ? moment : inZone(moment, zone);
  return `${at.slice(0, 10)}${saved[10] ?? "T"}${at.slice(11, 16)}${seconds}${zone}`;
}

/** Convert a local date and time to the offset in `zone`. */
function inZone(moment: string, zone: string): string {
  const [, sign, hours, minutes] = /^([+-])(\d{2}):(\d{2})$/u.exec(zone) ?? [];
  const offset = (Number(hours ?? 0) * 60 + Number(minutes ?? 0)) * (sign === "-" ? -1 : 1);
  return new Date(new Date(moment.replace(" ", "T")).getTime() + offset * 60_000).toISOString();
}
