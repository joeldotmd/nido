import { describe, expect, test } from "bun:test";
import { formatDuration, timeAgo } from "./durations.js";

describe("formatDuration", () => {
  test("writes nothing elapsed as 0s", () => {
    expect(formatDuration(0)).toEqual({ text: "0s", spoken: "0 seconds" });
    expect(formatDuration(0.4)).toEqual({ text: "0s", spoken: "0 seconds" });
  });

  test("writes a duration under a second in milliseconds", () => {
    expect(formatDuration(1)).toEqual({ text: "1ms", spoken: "1 millisecond" });
    expect(formatDuration(250)).toEqual({ text: "250ms", spoken: "250 milliseconds" });
    expect(formatDuration(999.9)).toEqual({ text: "999ms", spoken: "999 milliseconds" });
  });

  test("writes whole seconds up to 59s, rounded down", () => {
    expect(formatDuration(1000)).toEqual({ text: "1s", spoken: "1 second" });
    expect(formatDuration(12_700)).toEqual({ text: "12s", spoken: "12 seconds" });
    expect(formatDuration(59_999)).toEqual({ text: "59s", spoken: "59 seconds" });
  });

  test("writes minutes from 60s on, leaving out empty parts", () => {
    expect(formatDuration(60_000)).toEqual({ text: "1m", spoken: "1 minute" });
    expect(formatDuration(90_000)).toEqual({ text: "1m 30s", spoken: "1 minute 30 seconds" });
  });

  test("writes hours with the minutes and seconds that aren't empty", () => {
    expect(formatDuration(3_600_000)).toEqual({ text: "1h", spoken: "1 hour" });
    expect(formatDuration(7_500_000)).toEqual({ text: "2h 5m", spoken: "2 hours 5 minutes" });
    expect(formatDuration(3_601_000)).toEqual({ text: "1h 1s", spoken: "1 hour 1 second" });
    expect(formatDuration(86_399_000)).toEqual({
      text: "23h 59m 59s",
      spoken: "23 hours 59 minutes 59 seconds",
    });
  });

  test("writes days from 24h on, with the hours, minutes and seconds that aren't empty", () => {
    expect(formatDuration(86_400_000)).toEqual({ text: "1d", spoken: "1 day" });
    expect(formatDuration(93_784_000)).toEqual({
      text: "1d 2h 3m 4s",
      spoken: "1 day 2 hours 3 minutes 4 seconds",
    });
    expect(formatDuration(172_860_000)).toEqual({ text: "2d 1m", spoken: "2 days 1 minute" });
  });

  test("writes a negative or unknown duration as 0s", () => {
    expect(formatDuration(-500)).toEqual({ text: "0s", spoken: "0 seconds" });
    expect(formatDuration(Number.NaN)).toEqual({ text: "0s", spoken: "0 seconds" });
    expect(formatDuration(Number.POSITIVE_INFINITY)).toEqual({ text: "0s", spoken: "0 seconds" });
  });
});

describe("timeAgo", () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  test.each([
    [0, "1m ago", "1 minute ago"],
    [-5 * MINUTE, "1m ago", "1 minute ago"],
    [59 * MINUTE, "59m ago", "59 minutes ago"],
    [2 * HOUR + 30 * MINUTE, "2h ago", "2 hours ago"],
    [34 * HOUR, "yesterday", "yesterday"],
    [47 * HOUR, "2d ago", "2 days ago"],
  ])("writes %ims ago as %p and %p", (ago, text, spoken) => {
    const now = new Date(2026, 6, 15, 10).getTime();
    expect(timeAgo(now - ago, now)).toEqual({ text, spoken });
  });
});
