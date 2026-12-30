import { describe, expect, test } from "bun:test";
import { LineMatcher, type MatchingLinesOptions } from "./matching-lines.js";
import { plainTextMatcher } from "./text-match.js";

const matcher = (options: MatchingLinesOptions) =>
  new LineMatcher(plainTextMatcher("hit", false), options);
const match = (text: string, options: MatchingLinesOptions = {}) => matcher(options).match(text);
const numbers = (text: string, options: MatchingLinesOptions) =>
  match(text, options).lines.map(({ line, matches }) => (matches ? line : -line));

test("numbers lines from 1 and strips line endings", () => {
  const { lines } = match("\r\nhit\r\n\nhit");
  expect(lines.map(({ line, text }) => [line, text])).toEqual([
    [2, "hit"],
    [4, "hit"],
  ]);
  expect(match("").lines).toEqual([]);
});

describe("context lines", () => {
  test("stay within the bounds of the text", () => {
    expect(numbers("hit\nb\nc\nd\nhit\n", { before: 2, after: 1 })).toEqual([1, -2, -3, -4, 5]);
  });

  test("appear only once when nearby matches share them", () => {
    expect(numbers("a\nhit\nc\nhit\ne\nf", { before: 2, after: 2 })).toEqual([
      -1, 2, -3, 4, -5, -6,
    ]);
    expect(numbers("hit\nhit", { before: 1, after: 1 })).toEqual([1, 2]);
  });
});

describe("limits", () => {
  test("apply only when they exclude a matching line", () => {
    expect(match("hit\nhit", { maxMatchesPerFile: 2 }).limit).toBeNull();
    expect(match("hit\nhit\nhit", { maxMatchesPerFile: 2 })).toMatchObject({
      matches: 2,
      limit: "matches-per-file",
    });
  });

  test("count matching lines across successive calls", () => {
    const lines = matcher({ maxMatches: 2 });
    expect(lines.match("hit\nhit")).toMatchObject({ matches: 2, limit: null });
    expect(lines.match("none").limit).toBeNull();
    expect(lines.match("hit")).toMatchObject({ matches: 0, limit: "matches" });
  });
});

describe("long lines", () => {
  const cut = (text: string, maxLineLength = 20) => match(text, { maxLineLength }).lines[0]!;

  test("keep the match visible at the start, middle, or end", () => {
    for (const [before, after] of [
      [100_000, 0],
      [0, 100_000],
      [500, 500],
    ] as const) {
      const line = `${"x".repeat(before)}hit${"y".repeat(after)}`;
      const { text, matches, offset } = cut(line);
      expect(text.length).toBeLessThanOrEqual(20);
      expect(text.startsWith("…")).toBe(before > 0);
      expect(text.endsWith("…")).toBe(after > 0);
      const [range] = matches!;
      expect(text.slice(range!.start, range!.end)).toBe("hit");
      expect(range!.start + offset).toBe(before);
    }
  });

  test("preserve whole emoji when shortened", () => {
    for (let length = 5; length < 12; length += 1) {
      const { text } = cut(`${"😀".repeat(30)}hit${"😀".repeat(30)}`, length);
      expect(text.isWellFormed()).toBe(true);
      expect(text).toContain("hit");
    }
  });

  test("lose text only from the end when shown as context", () => {
    const { lines } = match(`hit\n${"x".repeat(50)}`, { after: 1, maxLineLength: 10 });
    expect(lines[1]).toMatchObject({ matches: null, text: `${"x".repeat(8)}…` });
  });
});

test("reports a slow line only when the matcher can give up", () => {
  const slowMatch = (canGiveUp: boolean) => {
    const find = () => {
      Bun.sleepSync(300);
      return null;
    };
    return new LineMatcher({ mayMatch: () => true, find, canGiveUp }, {}).match("a").gaveUp;
  };
  expect(slowMatch(true)).toBe(true);
  expect(slowMatch(false)).toBe(false);
});
