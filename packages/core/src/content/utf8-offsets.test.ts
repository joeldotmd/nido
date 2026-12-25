import { describe, expect, test } from "bun:test";
import { utf8Offsets } from "./utf8-offsets.js";

describe("UTF-8 offsets", () => {
  test("count multi-byte characters on every line, plus the bytes before the text", () => {
    const text = "a😀\r\n漢字\n\né";
    const offsetOf = utf8Offsets(text, 3);
    for (let offset = 0; offset <= text.length; offset++) {
      // Never between a surrogate pair's halves, as parser offsets never are.
      if (offset === 2) continue;
      expect(offsetOf(offset)).toBe(3 + Buffer.byteLength(text.slice(0, offset)));
    }
  });

  test("work for text without line breaks and for empty text", () => {
    expect(utf8Offsets("☕☕")(1)).toBe(3);
    expect(utf8Offsets("")(0)).toBe(0);
  });
});
