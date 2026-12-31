import { expect, test } from "bun:test";
import { housekeepingDue } from "./housekeeping.js";

const MB = 1024 ** 2;
const now = new Date("2026-11-10T09:30:00.000Z");
const ago = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60_000).toISOString();

test.each<[string, number, number, string | null, string | null, "pack" | "clean" | null]>([
  ["nothing new for days", 0, 0, ago(9), ago(9), null],
  ["a few new objects within a day", 10, MB, ago(0.9), ago(9), null],
  ["a few new objects after a day", 10, MB, ago(1), ago(9), "pack"],
  ["100 MB and 2,000 objects", 2000, 100 * MB, ago(0), ago(0), null],
  ["more than 100 MB", 1, 100 * MB + 1, ago(0), ago(0), "pack"],
  ["more than 2,000 objects", 2001, MB, ago(0), ago(0), "pack"],
  ["a month since the last cleaning", 0, 0, ago(0), ago(30), "clean"],
  ["times that aren't known yet", 10, MB, null, null, null],
  ["a system time that was set back", 10, MB, ago(-3), ago(9), "pack"],
])("%s", (_, looseObjects, looseBytes, packedAt, cleanedAt, kind) => {
  const size = { totalBytes: looseBytes, looseBytes, looseObjects };
  expect(housekeepingDue(size, { packedAt, cleanedAt }, now)).toBe(kind);
});
