const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** Return a valid calendar date in YYYY-MM-DD form, or null. */
function written(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCFullYear(year);
  const same = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return same ? date.toISOString().slice(0, 10) : null;
}

const YEAR_MS = 366 * 24 * 60 * 60 * 1000;

/** Choose the year that puts this date closest to `near`. */
function nearest(month: number, day: number, near: string): string | null {
  const from = Date.parse(near);
  const away = (each: string) => Math.abs(Date.parse(each) - from);
  const year = Number(near.slice(0, 4));
  return [year - 1, year, year + 1]
    .map((each) => written(each, month, day))
    .filter((each) => each !== null && away(each) <= YEAR_MS)
    .reduce(
      (best, each) => (best === null || (each && away(each) < away(best)) ? each : best),
      null,
    );
}

const monthNamed = (name: string) =>
  name.length < 3 ? 0 : MONTHS.findIndex((month) => month.startsWith(name)) + 1;

/**
 * Read dates such as 2027/1/6, Jan 6th, 6th January or 1/6/27. In short numeric dates, treat the
 * first number as the month unless it exceeds 12. If the year is missing, choose the date closest
 * to `near`. Return null for invalid dates.
 */
export function typedDay(typed: string, near: string): string | null {
  const text = typed.trim().toLowerCase();
  const iso = /^(\d{4})([/-])(\d{1,2})\2(\d{1,2})$/u.exec(text);
  if (iso) return written(Number(iso[1]), Number(iso[3]), Number(iso[4]));
  const numbers = /^(\d{1,2})([/-])(\d{1,2})(?:\2(\d{2}|\d{4}))?$/u.exec(text);
  const words =
    /^(?<name>[a-z]{3,})\.?\s+(?<day>\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(?<year>\d{4}))?$/u.exec(
      text,
    ) ??
    /^(?<day>\d{1,2})(?:st|nd|rd|th)?\s+(?<name>[a-z]{3,})\.?(?:\s*,?\s*(?<year>\d{4}))?$/u.exec(
      text,
    );
  let [month, day, year] = [0, 0, ""];
  if (numbers) {
    [month, day, year] = [Number(numbers[1]), Number(numbers[3]), numbers[4] ?? ""];
    if (month > 12) [month, day] = [day, month];
    if (year.length === 2) year = `20${year}`;
  } else if (words) {
    const { name = "", day: number, year: typedYear = "" } = words.groups ?? {};
    [month, day, year] = [monthNamed(name), Number(number), typedYear];
  }
  if (month < 1 || month > 12) return null;
  return year === "" ? nearest(month, day, near) : written(Number(year), month, day);
}

/**
 * Match a partially typed day, year or time at the end of the input, including the first letter of
 * st, nd, rd or th.
 */
const UNFINISHED =
  /(?:(?<=\d)[snrt]|[\s,/-]+\d{0,3}|[\s,]+(?:at\s*)?\d{1,2}(?::\d{0,2})?\s*[ap]?)$/iu;

/**
 * Show the typed date on the calendar. If only the month is clear, show its first day. Return null
 * until the month is known.
 */
export function dayInProgress(
  typed: string,
  near: string,
): { day: string } | { month: string } | null {
  for (let text = typed.trim().toLowerCase(); text !== "";) {
    const day = typedDay(text, near) ?? typedMoment(text, near)?.slice(0, 10);
    if (day) return { day };
    const [, year, number, name = ""] =
      /^(?:(\d{4})[/-])?(?:(\d{1,2})|([a-z]+)\.?)$/u.exec(text) ?? [];
    const month = number === undefined ? monthNamed(name) : Number(number);
    if (month >= 1 && month <= 12) {
      const first = year ? written(Number(year), month, 1) : nearest(month, 1, near);
      return first === null ? null : { month: first };
    }
    const before = text.replace(UNFINISHED, "");
    if (before === text) return null;
    text = before;
  }
  return null;
}

/** A date and time in the file can include seconds and a time zone. */
const MOMENT =
  /^(\d{4}-\d{2}-\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/u;
const CLOCK = /(\d{1,2})(?::(\d{2}))?\s*([ap])(?:\.?m\.?)?$|(\d{1,2}):(\d{2})$/iu;

/**
 * Split the time from the end of the text and return it in 24-hour format with the preceding text.
 * For example, 2p becomes 14:00 and noon becomes 12:00. Without AM or PM, a single digit from 1 to 6
 * means afternoon.
 */
function endingTime(text: string): { time: string; before: string } | null {
  const noon = /\bnoon$/iu.exec(text);
  if (noon) return { time: "12:00", before: text.slice(0, noon.index) };
  const clock = CLOCK.exec(text);
  if (!clock) return null;
  const [, hour12, minute12 = "00", half, hour24, minute24] = clock;
  const minute = Number(half ? minute12 : minute24);
  let hour = Number(half ? hour12 : hour24);
  if (minute > 59 || (half ? hour < 1 || hour > 12 : hour > 23)) return null;
  if (half) hour = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  else if (/^[1-6]$/u.test(hour24 ?? "")) hour += 12;
  const pad = (part: number) => String(part).padStart(2, "0");
  return { time: `${pad(hour)}:${pad(minute)}`, before: text.slice(0, clock.index) };
}

/**
 * Read a time on its own. In addition to the formats accepted by `endingTime`, accept an hour alone
 * or four digits such as 1430. Return HH:mm or null.
 */
export function typedTime(typed: string): string | null {
  const text = typed.trim();
  const [, hour, minutes = "00"] = /^(\d{1,2}|\d{2}(?=\d{2}$))(\d{2})?$/u.exec(text) ?? [];
  const ending = endingTime(hour === undefined ? text : `${hour}:${minutes}`);
  return ending?.before === "" ? ending.time : null;
}

/** The time that what's typed so far leads to, for a list to go to: "4:3" is `16:30`. */
export function timeInProgress(typed: string): string | null {
  const text = typed.trim();
  const short = /^\d{3}$/u.test(text) ? typedTime(text) : null;
  if (short !== null) return short;
  const [, hour, minutes = "", half] =
    /^(\d{1,2})(?::(\d{0,2}))?\s*(?:([ap])\.?m?\.?)?$/iu.exec(text) ??
    /^(\d{2})(\d{1,2})$/u.exec(text) ??
    [];
  if (hour === undefined) return typedTime(text);
  return typedTime(`${hour}:${minutes.padEnd(2, "0")}${half ? ` ${half}m` : ""}`);
}

/**
 * Accept a date followed by a time such as 2:30 PM or 14:30. Preserve the file format when supplied.
 * Return null for invalid input.
 */
export function typedMoment(typed: string, today: string): string | null {
  const text = typed.trim();
  const day = MOMENT.exec(text)?.[1];
  if (day !== undefined) return typedDay(day, today) === null ? null : text;
  const ending = endingTime(text);
  // Require a space or comma before the time.
  if (!ending || !/[\s,]$/u.test(ending.before)) return null;
  const on = typedDay(ending.before.replace(/(?:\s*,|\s+at)?\s*$/iu, ""), today);
  return on === null ? null : `${on}T${ending.time}`;
}

const BETWEEN = /\s*[–—]\s*|\s+(?:-|to)\s+/iu;
/** Match two dates separated by a slash in the file. */
const RANGE = /^(\d{4}-\d{2}-\d{2}[^/]*)\/(\d{4}-\d{2}-\d{2}[^/]*)$/u;

const dayOrMoment = (typed: string, near: string) =>
  typedDay(typed, near) ?? typedMoment(typed, near);

/**
 * Infer the start year from an explicit end year, otherwise from today. Infer the end year from the
 * start.
 */
export function nearEnds(from: string, to: string, today: string): [string, string] {
  const end = dayOrMoment(to, today);
  // An explicit year gives the same date even when the reference year changes.
  const hasYear = end !== null && end === dayOrMoment(to, "1970-01-01");
  const nearStart = hasYear ? end.slice(0, 10) : today;
  return [nearStart, dayOrMoment(from, nearStart)?.slice(0, 10) ?? today];
}

/**
 * Accept a dash or “to” between dates, or a slash in the file format. A time alone at the end uses
 * the start date. A single date has no end. Return null if either end is invalid.
 */
export function typedRange(
  typed: string,
  today: string,
): { start: string; end: string | null } | null {
  const text = typed.trim();
  const [from = "", to, ...more] = RANGE.exec(text)?.slice(1) ?? text.split(BETWEEN);
  if (more.length > 0) return null;
  const [nearStart, nearEnd] = nearEnds(from, to ?? "", today);
  const start = dayOrMoment(from, nearStart);
  if (start === null) return null;
  if (to === undefined) return { start, end: null };
  const time = endingTime(to);
  const sameDay = time?.before === "" && MOMENT.test(start);
  const end = sameDay ? `${start.slice(0, 10)}T${time.time}` : dayOrMoment(to, nearEnd);
  return end === null ? null : { start, end };
}
