import { formatDuration, type DurationText } from "@nido/core/durations";

const SECOND_MS = 1000;
const WEEK_MS = 7 * 86_400_000;
/** Each unit `formatDuration()` writes from seconds up, largest first. */
const UNITS_MS = [86_400_000, 3_600_000, 60_000, SECOND_MS];

/**
 * When a chat was last active, short for its row: only the largest unit, such as "3h", which screen
 * readers hear as "3 hours". From a week on it's the date, with its year when it isn't this year's.
 */
export function chatTime(value: string, now: Date): DurationText {
  const date = new Date(value);
  const since = Math.max(now.getTime() - date.getTime(), SECOND_MS);
  if (since >= WEEK_MS) {
    const text = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    }).format(date);
    return { text, spoken: text };
  }
  const unit = UNITS_MS.find((ms) => since >= ms) ?? SECOND_MS;
  return formatDuration(Math.floor(since / unit) * unit);
}
