import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

/** Both entries allow the Markdown parser's dependencies and the ID library. */
const PARSER_PACKAGES = [
  "mdast-util-from-markdown",
  "mdast-util-gfm",
  "micromark-extension-gfm",
  "micromark-util-character",
  "uuidv7",
];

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

// The Web bundles these entries, so nothing they reach may touch files or Node.
describe("Core's entries for the browser", () => {
  test("the Markdown reader imports only the parser packages and the ID library", () => {
    const { files, packages } = reachedModules(new URL("./markdown-reader.ts", import.meta.url));
    expect(files.some((file) => file.endsWith("/markdown/mdast-parser.ts"))).toBe(true);
    const allowed = new Set(PARSER_PACKAGES);
    expect([...packages].filter((name) => !allowed.has(name))).toEqual([]);
  });

  test("the Page writer also allows heading anchors, text widths, and Markdown serialization", () => {
    const { files, packages } = reachedModules(new URL("./page-text.ts", import.meta.url));
    expect(files.some((file) => file.endsWith("/page-edit/apply-page-edits.ts"))).toBe(true);
    // Heading anchors, table column widths and the Markdown writer.
    const allowed = new Set([
      ...PARSER_PACKAGES,
      "get-east-asian-width",
      "github-slugger",
      "mdast-util-to-markdown",
    ]);
    expect([...packages].filter((name) => !allowed.has(name))).toEqual([]);
  });

  test("the list of actions imports no package", () => {
    const { files, packages } = reachedModules(new URL("../actions/index.ts", import.meta.url));
    expect(files.some((file) => file.endsWith("/actions/reading.ts"))).toBe(true);
    expect([...packages]).toEqual([]);
  });
});
