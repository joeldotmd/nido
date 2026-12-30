import { describe, expect, test } from "bun:test";
import { plainTextMatcher } from "./text-match.js";

function marked(line: string, text: string, caseSensitive = false): string[] | null {
  const ranges = plainTextMatcher(text, caseSensitive).find(line, Infinity);
  return ranges && ranges.map(({ start, end }) => line.slice(start, end));
}

describe("plain text", () => {
  test("treats regular expression symbols literally", () => {
    expect(marked("sum = total(a.b)", "total(")).toEqual(["total("]);
    expect(marked("sum = total(aXb)", "a.b")).toBeNull();
    expect(marked("[x]* $1 \\d", "]* $1 \\")).toEqual(["]* $1 \\"]);
  });

  test("ignores case and accents by default and checks both in case-sensitive mode", () => {
    expect(marked("Café, CAFE", "cafe")).toEqual(["Café", "CAFE"]);
    expect(marked("cafe", "CAFÉ")).toEqual(["cafe"]);
    expect(marked("Café cafe", "cafe", true)).toEqual(["cafe"]);
    expect(marked("CAFE", "cafe", true)).toBeNull();
  });

  test("marks the original characters when folding changes the length", () => {
    // Combining accents can occur before, within, or at the end of a match.
    expect(marked("e\u0301e\u0301 cafe\u0301!", "cafe")).toEqual(["cafe\u0301"]);
    expect(marked("한글 한글 cafe", "cafe")).toEqual(["cafe"]);
    expect(marked("a 한글 b", "글")).toEqual(["글"]);
    expect(marked("İstanbul 😀 total", "total")).toEqual(["total"]);
    expect(marked("İstanbul", "istanbul")).toEqual(["İstanbul"]);
  });

  test("matches a standalone accent literally", () => {
    expect(marked("cafe\u0301", "\u0301")).toEqual(["\u0301"]);
    expect(marked("cafe", "\u0301")).toBeNull();
  });

  test("includes matches up to the specified distance from the first match", () => {
    const { find } = plainTextMatcher("ab", false);
    expect(find("ab ab  ab", 3)).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 5 },
    ]);
  });
});
