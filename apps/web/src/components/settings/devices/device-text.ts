const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

export function lastActiveText(lastUsedAt: number, now: number): string {
  const ago = Math.max(now - lastUsedAt, 0);
  if (ago < HOUR_MS) return `Active ${Math.max(Math.floor(ago / MINUTE_MS), 1)}m ago`;
  if (ago < DAY_MS) return `Active ${Math.floor(ago / HOUR_MS)}h ago`;
  // Round because local midnights can be 23h or 25h apart when clocks change.
  const days = Math.round((startOfDay(now) - startOfDay(lastUsedAt)) / DAY_MS);
  return days === 1 ? "Active yesterday" : `Active ${days}d ago`;
}

export function expiresInText(leftMs: number): string {
  const seconds = Math.max(Math.ceil(leftMs / 1000), 0);
  const minutes = Math.floor(seconds / 60);
  return `Expires in ${minutes > 0 ? `${minutes}m ` : ""}${seconds % 60}s`;
}

export function deviceAddedText(browser: string): string {
  return `${browser.split(" on ").at(-1)} added`;
}
