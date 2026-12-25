import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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

/** The packages the browser entry may reach: the Markdown parser's, and the ID library. */
const ALLOWED_PACKAGES = new Set([
  "mdast-util-from-markdown",
  "mdast-util-gfm",
  "micromark-extension-gfm",
  "micromark-util-character",
  "uuidv7",
]);

const TYPE_IMPORT = /^import type \{[^}]*\} from "[^"]+";$/gmu;
const EXPORT_TYPE = /^export type \{[^}]*\} from "[^"]+";$/gmu;
const SPECIFIER = /\b(?:from|import)\s*\(?\s*"([^"]+)"|\brequire\s*\(\s*"([^"]+)"/gu;

/** Every module `entry` reaches through imports that stay in the bundle, files and packages. */
function reachedModules(entry: URL): { files: string[]; packages: Set<string> } {
  const files: string[] = [];
  const packages = new Set<string>();
  const walk = (url: URL) => {
    if (files.includes(url.pathname)) return;
    files.push(url.pathname);
    const code = readFileSync(url, "utf8").replace(TYPE_IMPORT, "").replace(EXPORT_TYPE, "");
    for (const match of code.matchAll(SPECIFIER)) {
      const specifier = (match[1] ?? match[2])!;
      if (specifier.startsWith(".")) walk(new URL(specifier.replace(/\.js$/u, ".ts"), url));
      else packages.add(specifier);
    }
  };
  walk(entry);
  return { files, packages };
}

// The Web bundles this entry, so nothing it reaches may touch files or Node.
test("reaches only the parser's packages, and no Node built-in", () => {
  const { files, packages } = reachedModules(new URL("./markdown-reader.ts", import.meta.url));
  expect(files.some((file) => file.endsWith("/markdown/mdast-parser.ts"))).toBe(true);
  expect([...packages].filter((name) => !ALLOWED_PACKAGES.has(name))).toEqual([]);
});
