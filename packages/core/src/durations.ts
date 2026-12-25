/** A duration as users see it ("1m 30s") and as screen readers read it ("1 minute 30 seconds"). */
export type DurationText = { text: string; spoken: string };

const unit = (count: number, name: string) => `${count} ${name}${count === 1 ? "" : "s"}`;

/**
 * Each part is whole, rounded down as a timer counts, and empty parts are left out: "250ms",
 * "12s", "1m 30s", "1d 2h". Anything that isn't a finite number above zero reads "0s".
 */
export function formatDuration(milliseconds: number): DurationText {
  const total = Number.isFinite(milliseconds) ? Math.max(0, Math.floor(milliseconds)) : 0;
  if (total === 0) return { text: "0s", spoken: "0 seconds" };
  if (total < 1000) return { text: `${total}ms`, spoken: unit(total, "millisecond") };

  const seconds = Math.floor(total / 1000);
  const parts = [
    { count: Math.floor(seconds / 86_400), short: "d", name: "day" },
    { count: Math.floor((seconds % 86_400) / 3600), short: "h", name: "hour" },
    { count: Math.floor((seconds % 3600) / 60), short: "m", name: "minute" },
    { count: seconds % 60, short: "s", name: "second" },
  ].filter((part) => part.count > 0);
  return {
    text: parts.map((part) => `${part.count}${part.short}`).join(" "),
    spoken: parts.map((part) => unit(part.count, part.name)).join(" "),
  };
}
