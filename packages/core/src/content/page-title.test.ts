import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { savedTitle, titleFromName } from "./page-title.js";

describe("a title made from a Page's name", () => {
  test("turns dashes and underscores into spaces and starts each word with a capital", () => {
    expect(titleFromName("trip-plan")).toBe("Trip Plan");
    expect(titleFromName("kanban_board")).toBe("Kanban Board");
    expect(titleFromName("école-notes")).toBe("École Notes");
  });

  test("keeps periods, and the letters after a word's first as written", () => {
    expect(titleFromName("v1.2-plan")).toBe("V1.2 Plan");
    expect(titleFromName("API-notes")).toBe("API Notes");
  });

  test("joins runs of separators into one space and drops them at the ends", () => {
    expect(titleFromName("-trip--plan_")).toBe("Trip Plan");
  });

  test("leaves a word with a capital after its first letter as written", () => {
    expect(titleFromName("iOS-ideas")).toBe("iOS Ideas");
    expect(titleFromName("macOS_setup")).toBe("macOS Setup");
    expect(titleFromName("eBay-sales")).toBe("eBay Sales");
  });

  test("keeps a name made only of separators as it is", () => {
    expect(titleFromName("--")).toBe("--");
  });
});

describe("the frontmatter's saved title", () => {
  // The parsed frontmatter and its text, as the head reader passes them.
  const titleOf = (frontmatter: string) =>
    savedTitle(parseFrontmatter(`---\n${frontmatter}---\n`).data, `---\n${frontmatter}---\n`);

  test("is the `title:` text, without spaces at its ends", () => {
    expect(titleOf('title: "  Kanban Board "\n')).toBe("Kanban Board");
  });

  test("keeps a number or yes/no as written, not as YAML reads it", () => {
    expect(titleOf("title: 1984\n")).toBe("1984");
    expect(titleOf("title: 1.0\n")).toBe("1.0");
    expect(titleOf("title: true # draft\n")).toBe("true");
    expect(titleOf("nido:\n  title: 2\ntitle: 0x1F\n")).toBe("0x1F");
    // Without a line to read it from, the value YAML gave.
    expect(savedTitle({ title: 1984 }, "")).toBe("1984");
  });

  test("turns control characters into spaces, so a line break or a color code can't reach a terminal", () => {
    expect(titleOf('title: "Kanban\\nBoard"\n')).toBe("Kanban Board");
    expect(titleOf('title: "\\e[31mRed\\e[0m Alert\\t"\n')).toBe("[31mRed [0m Alert");
    expect(savedTitle({ title: "Trip\r\n\u0085Plan\u007f" }, "")).toBe("Trip Plan");
    expect(savedTitle({ title: "\u0000\u001b" }, "")).toBeNull();
  });

  test("is null when there's no text to show", () => {
    expect(titleOf("tags: [idea]\n")).toBeNull();
    expect(titleOf('title: "  "\n')).toBeNull();
    expect(titleOf("title:\n")).toBeNull();
    expect(titleOf("title: [a, b]\n")).toBeNull();
    expect(savedTitle("just a value", "")).toBeNull();
    expect(savedTitle(null, "")).toBeNull();
  });
});
