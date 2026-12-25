import { describe, expect, test } from "bun:test";
import { frontmatterBounds } from "./frontmatter-bounds.js";

describe("frontmatter bounds", () => {
  test("give the closing line and where the body starts", () => {
    const text = "---\na: 1\n---  \r\nBody\n";
    expect(frontmatterBounds(text)).toEqual({
      closingAt: text.indexOf("---", 3),
      closingEnd: text.indexOf("\r"),
      bodyStart: text.indexOf("Body"),
    });
  });

  test("find an empty frontmatter's closing line, and one at the end of the file", () => {
    expect(frontmatterBounds("---\n---\nBody")).toEqual({
      closingAt: 4,
      closingEnd: 7,
      bodyStart: 8,
    });
    expect(frontmatterBounds("---\na: 1\n---")).toEqual({
      closingAt: 9,
      closingEnd: 12,
      bodyStart: 12,
    });
  });

  test("are null without an opening or a closing line", () => {
    expect(frontmatterBounds("# Title\n---\n")).toBeNull();
    expect(frontmatterBounds("---\na: 1\n")).toBeNull();
    expect(frontmatterBounds("----\n---\n")).toBeNull();
  });
});
