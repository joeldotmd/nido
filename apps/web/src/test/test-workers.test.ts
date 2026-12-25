import { describe, expect, test } from "vitest";
import { testWorkers } from "./test-workers";

describe("NIDO_TEST_WORKERS", () => {
  test("caps the test workers at the count it gives", () => {
    expect(testWorkers({ NIDO_TEST_WORKERS: "1" })).toBe(1);
    expect(testWorkers({ NIDO_TEST_WORKERS: "3" })).toBe(3);
  });

  test("leaves the tools' own defaults when it's unset or empty", () => {
    expect(testWorkers({})).toBeUndefined();
    expect(testWorkers({ NIDO_TEST_WORKERS: "" })).toBeUndefined();
  });

  test("refuses anything but a whole count of 1 or more", () => {
    for (const value of ["0", "two", "1.5", "50%"]) {
      expect(() => testWorkers({ NIDO_TEST_WORKERS: value })).toThrow(/NIDO_TEST_WORKERS/);
    }
  });
});
