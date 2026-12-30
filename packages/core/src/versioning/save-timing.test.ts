import { describe, expect, test } from "bun:test";
import { addChange, isDailySaveDue, joinChanges, nextSave, retryDelayMs } from "./save-timing.js";

const minutes = (count: number) => count * 60_000;

describe("nextSave", () => {
  // Delay and maximum delay in minutes, the last change after the first, then when it's saved.
  test.each([
    ["Frequent, one change", 1, 5, 0, 1, "delay"],
    ["Frequent, steady typing", 1, 5, 4.5, 5, "max-delay"],
    ["Balanced, one change", 2, 10, 0, 2, "delay"],
    ["Balanced, both at once", 2, 10, 8, 10, "delay"],
    ["Balanced, steady typing", 2, 10, 9, 10, "max-delay"],
    ["Relaxed, one change", 10, 60, 0, 10, "delay"],
    ["Relaxed, steady typing", 10, 60, 55, 60, "max-delay"],
    ["the longest delay", 60, 1440, 30, 90, "delay"],
    ["the longest maximum", 60, 1440, 1400, 1440, "max-delay"],
    ["equal delays", 5, 5, 1, 5, "max-delay"],
  ] as const)("%s", (_, saveDelayMinutes, maximumDelayMinutes, last, at, reason) => {
    const start = minutes(1000);
    const unsaved = { firstAt: start, lastAt: start + minutes(last) };
    expect(nextSave(unsaved, { saveDelayMinutes, maximumDelayMinutes })).toEqual({
      at: start + minutes(at),
      reason,
    });
  });
});

test("a failed save keeps the time of its first change", () => {
  const taken = addChange(addChange(null, 10), 20);
  expect(taken).toEqual({ firstAt: 10, lastAt: 20 });
  expect(joinChanges(taken, null)).toEqual(taken);
  expect(joinChanges(null, taken)).toEqual(taken);
  expect(joinChanges(taken, { firstAt: 30, lastAt: 40 })).toEqual({ firstAt: 10, lastAt: 40 });
});

test("failed saves wait longer each time, 30m at most", () => {
  expect([1, 2, 3, 4, 5, 6, 50].map(retryDelayMs)).toEqual([1, 2, 5, 10, 30, 30, 30].map(minutes));
});

test("the daily save waits for a quiet moment", () => {
  const day = minutes(24 * 60);
  expect(isDailySaveDue(day - 1, 0, null)).toBe(false);
  expect(isDailySaveDue(day, 0, null)).toBe(true);
  expect(isDailySaveDue(day, 0, day + minutes(1))).toBe(false);
  expect(isDailySaveDue(day, 0, day + minutes(2))).toBe(true);
});
