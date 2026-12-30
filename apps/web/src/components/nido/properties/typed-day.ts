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

/** `2027-01-15` for a day that exists, or null. */
function written(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCFullYear(year);
  const same = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return same ? date.toISOString().slice(0, 10) : null;
}

/**
 * The day a person typed, as `2027-01-15`: that form, or a month's name with the day before or
 * after it, such as "Jan 6, 2027", "6 January 2027", or "Jan 6" in the year of `today`. Null for
 * anything else, numbers alone such as 1/6/2027 included, since countries read them differently.
 */
export function typedDay(typed: string, today: string): string | null {
  const text = typed.trim().toLowerCase();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(text);
  if (iso) return written(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const words =
    /^(?<month>[a-z]{3,})\.?\s+(?<day>\d{1,2})(?:\s*,?\s*(?<year>\d{4}))?$/u.exec(text) ??
    /^(?<day>\d{1,2})\s+(?<month>[a-z]{3,})\.?(?:\s*,?\s*(?<year>\d{4}))?$/u.exec(text);
  const { month = "", day, year = today.slice(0, 4) } = words?.groups ?? {};
  const at = month === "" ? -1 : MONTHS.findIndex((name) => name.startsWith(month));
  return at === -1 ? null : written(Number(year), at + 1, Number(day));
}
