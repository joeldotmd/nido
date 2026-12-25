import { describe, expect, it } from "vitest";
import { chatTime } from "./chat-time";

const now = new Date("2026-12-12T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe("chatTime", () => {
  it("gives only the largest part of the time since, short and spoken", () => {
    expect(chatTime(ago(12_400), now)).toEqual({ text: "12s", spoken: "12 seconds" });
    expect(chatTime(ago(5 * 60_000 + 30_000), now)).toEqual({ text: "5m", spoken: "5 minutes" });
    expect(chatTime(ago(3 * 3_600_000 + 25 * 60_000), now)).toEqual({
      text: "3h",
      spoken: "3 hours",
    });
    expect(chatTime(ago(86_400_000), now)).toEqual({ text: "1d", spoken: "1 day" });
    expect(chatTime(ago(6 * 86_400_000 + 23 * 3_600_000), now)).toEqual({
      text: "6d",
      spoken: "6 days",
    });
  });

  it("reads under a second, or a time a little ahead of this clock, as 1s", () => {
    expect(chatTime(ago(200), now)).toEqual({ text: "1s", spoken: "1 second" });
    expect(chatTime(ago(-5000), now)).toEqual({ text: "1s", spoken: "1 second" });
  });

  it("gives the date from a week on, with the year only when it isn't this year's", () => {
    const date = (value: string, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", ...options }).format(
        new Date(value),
      );
    const lastMonth = "2026-11-29T09:00:00.000Z";
    expect(chatTime(lastMonth, now)).toEqual({
      text: date(lastMonth, {}),
      spoken: date(lastMonth, {}),
    });
    const lastYear = "2025-11-29T09:00:00.000Z";
    expect(chatTime(lastYear, now).text).toBe(date(lastYear, { year: "numeric" }));
  });
});
