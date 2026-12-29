import { describe, expect, test } from "bun:test";
import { expressionMatcher, needsLineBreak } from "./expression-match.js";

describe("regular expressions", () => {
  const ranges = (line: string, source: string, caseSensitive = false) => {
    const expression = expressionMatcher(source, caseSensitive);
    if (expression.status === "invalid") throw new Error(expression.detail);
    return expression.matcher.find(line, Infinity);
  };

  test("finds all matches, respects accents, and ignores case by default", () => {
    expect(ranges("a1 B22", "[ab]\\d+")).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 6 },
    ]);
    expect(ranges("a1 B22", "[ab]\\d+", true)).toEqual([{ start: 0, end: 2 }]);
    expect(ranges("café", "cafe")).toBeNull();
  });

  test("counts an empty match without highlighting any characters", () => {
    expect(ranges("", "^$")).toEqual([]);
    expect(ranges("x", "^$")).toBeNull();
  });

  test("uses Unicode mode for emoji and falls back for patterns it rejects", () => {
    expect(ranges("a-b {", "\\-b \\{|{")).toEqual([{ start: 1, end: 5 }]);
    expect(ranges("😀!", "^.!")).toEqual([{ start: 0, end: 3 }]);
  });

  test.each([
    ["total(", "unclosed-parenthesis"],
    ["(?:a", "unclosed-parenthesis"],
    ["a)", "unopened-parenthesis"],
    ["[ab", "unclosed-bracket"],
    ["([)]", "unclosed-parenthesis"],
    ["\\((", "unclosed-parenthesis"],
    ["a\\", "trailing-backslash"],
    ["*a", "other"],
    ["[z-a]", "other"],
  ] as const)("names the problem in %s", (source, problem) => {
    expect(expressionMatcher(source, false)).toMatchObject({ status: "invalid", problem });
  });
});

test.each([
  ["a\\nb", true],
  ["a\\r?\\nb", true],
  ["\\\\\\n", true],
  ["a\\\\nb", false],
  ["[^\\n]+", false],
  ["a\\n?", false],
  ["a\\n*b", false],
  ["a\\r?$", false],
  ["(^|\\n)import", false],
  ["foo(\\n|$)", false],
  ["import|b\\n", false],
  ["b\\n|import", false],
  ["(?:\\n)?import", false],
  ["import(?!\\n)", false],
  ["(a|b)\\n", true],
  ["[|(]\\n", true],
  ["\\(\\n", true],
  ["name", false],
] as const)("checks whether %s requires a line break", (source, needed) => {
  expect(needsLineBreak(source)).toBe(needed);
});
