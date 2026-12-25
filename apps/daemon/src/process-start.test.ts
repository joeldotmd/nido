import { describe, expect, test } from "bun:test";
import { fileTimeToUnixMilliseconds, parseElapsedSeconds } from "./process-start.js";

describe("parseElapsedSeconds", () => {
  test("reads each of ps's elapsed time forms", () => {
    expect(parseElapsedSeconds("   00:07\n")).toBe(7);
    expect(parseElapsedSeconds("12:34")).toBe(754);
    expect(parseElapsedSeconds("01:02:03")).toBe(3723);
    expect(parseElapsedSeconds("2-01:02:03")).toBe(176_523);
  });

  test("reads nothing from the empty answer for a process that's gone", () => {
    expect(parseElapsedSeconds("")).toBeNull();
    expect(parseElapsedSeconds("ELAPSED")).toBeNull();
  });
});

describe("fileTimeToUnixMilliseconds", () => {
  test("counts from the Unix epoch and rounds down to the millisecond", () => {
    expect(fileTimeToUnixMilliseconds("116444736000000000")).toBe(0);
    // 2026-12-01T13:16:51.123Z, plus 456.7µs.
    expect(fileTimeToUnixMilliseconds("134406046111234567")).toBe(
      Date.parse("2026-12-01T13:16:51.123Z"),
    );
  });
});
