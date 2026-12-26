import { describe, expect, test } from "bun:test";
import { readMarkdownBlocks, schemeLinkTarget } from "./markdown-reader.js";

describe("readMarkdownBlocks", () => {
  test("reads text with no frontmatter, so a `---` at the start is a divider", () => {
    const text = "---\n\n# Plan\n\nSome **bold** text.";
    const blocks = readMarkdownBlocks(text);
    expect(blocks.map((block) => block.type)).toEqual(["thematic-break", "heading", "paragraph"]);
    const [, heading] = blocks;
    expect(text.slice(heading!.range.start, heading!.range.end)).toBe("# Plan");
  });

  test("reads nothing from empty text", () => {
    expect(readMarkdownBlocks("")).toEqual([]);
  });
});

describe("schemeLinkTarget", () => {
  test("sends a web link out of Nido", () => {
    expect(schemeLinkTarget("https://example.com/a")).toEqual({
      kind: "external",
      href: "https://example.com/a",
    });
    expect(schemeLinkTarget("mailto:someone@example.com")?.kind).toBe("external");
  });

  test("goes nowhere for code, an Office app or a file on the computer", () => {
    const reason = (href: string) => {
      const target = schemeLinkTarget(href);
      return target?.kind === "broken" ? target.reason : target?.kind;
    };
    expect(reason(" Java\tScript:alert(1)")).toBe("unsafe-scheme");
    expect(reason("ms-word:ofe|u|https://example.com/a.docx")).toBe("office-app");
    expect(reason("file:///etc/hosts")).toBe("local-file");
    expect(reason("C:/a.pdf")).toBe("local-file");
  });

  test("leaves a link with no scheme to the Nest", () => {
    expect(schemeLinkTarget("notes/plan.md")).toBeNull();
    expect(schemeLinkTarget("#goals")).toBeNull();
  });
});
