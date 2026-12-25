import { describe, expect, test } from "bun:test";
import { cutText } from "./steps";

const bytesOf = (text: string) => new TextEncoder().encode(text).length;

describe("cutText", () => {
  test("keeps a text that fits", () => {
    expect(cutText("hello", 5)).toEqual({ text: "hello", cutBytes: null });
    expect(cutText("é".repeat(4), 8)).toEqual({ text: "éééé", cutBytes: null });
  });

  test("cuts a long text to the limit and gives its full size", () => {
    expect(cutText("abcdefgh", 5)).toEqual({ text: "abcde", cutBytes: 8 });
  });

  test("never cuts through a character", () => {
    // "é" is 2 bytes, "€" is 3, and "😀" is 4, in two JavaScript string units.
    for (const char of ["é", "€", "😀"]) {
      const text = `a${char.repeat(10)}`;
      for (let limit = 1; limit < bytesOf(text); limit += 1) {
        const { text: kept, cutBytes } = cutText(text, limit);
        expect(cutBytes).toBe(bytesOf(text));
        expect(bytesOf(kept)).toBeLessThanOrEqual(limit);
        expect(bytesOf(kept)).toBeGreaterThan(limit - bytesOf(char));
        expect(kept).not.toContain("�");
        expect(text.startsWith(kept)).toBe(true);
      }
    }
  });
});
