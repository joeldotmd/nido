import { afterEach, expect, test } from "bun:test";
import { useSteppedClock } from "./stepped-clock.js";

let restore: (() => void) | undefined;
afterEach(() => restore?.());

test("each new Date() reads one second later than the one before", () => {
  restore = useSteppedClock("2026-01-01T09:00:00Z");
  expect(new Date().toISOString()).toBe("2026-01-01T09:00:00.000Z");
  expect(new Date().toISOString()).toBe("2026-01-01T09:00:01.000Z");
});

test("leaves Date.now() and dates made from a value alone", () => {
  const before = Date.now();
  restore = useSteppedClock("2026-01-01T09:00:00Z");
  expect(Date.now()).toBeGreaterThanOrEqual(before);
  expect(new Date(0).toISOString()).toBe("1970-01-01T00:00:00.000Z");
  expect(new Date() instanceof Date).toBe(true);
});

test("puts the real clock back", () => {
  const RealDate = Date;
  useSteppedClock("2026-01-01T09:00:00Z")();
  expect(Date).toBe(RealDate);
});

test("refuses a start time it can't read", () => {
  expect(() => useSteppedClock("soon")).toThrow("Unable to read the clock's start time: soon");
});
