import { timeAgo } from "@nido/core/durations";

export function lastActiveText(lastUsedAt: number, now: number): string {
  return `Active ${timeAgo(lastUsedAt, now).text}`;
}

export function expiresInText(leftMs: number): string {
  const seconds = Math.max(Math.ceil(leftMs / 1000), 0);
  const minutes = Math.floor(seconds / 60);
  return `Expires in ${minutes > 0 ? `${minutes}m ` : ""}${seconds % 60}s`;
}

export function deviceAddedText(browser: string): string {
  return `${browser.split(" on ").at(-1)} added`;
}
