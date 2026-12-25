import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import { Tag, tags } from "@lezer/highlight";
import { syntaxClass, syntaxColors, syntaxHighlighter } from "./highlighter";

const css = readFileSync(path.join(import.meta.dirname, "../tokens.css"), "utf8");
const classes = new Set<string>(syntaxColors.map(syntaxClass));

describe("syntaxHighlighter", () => {
  for (const [name, tag] of Object.entries(tags)) {
    if (!(tag instanceof Tag)) continue;
    it(`gives the ${name} tag a code color`, () => {
      const style = syntaxHighlighter.style([tag]);
      expect(style === null ? false : classes.has(style)).toBe(true);
    });
  }

  it("colors a modified tag as its base tag, unless it has its own color", () => {
    expect(syntaxHighlighter.style([tags.definition(tags.variableName)])).toBe(
      syntaxClass("variable"),
    );
    expect(syntaxHighlighter.style([tags.function(tags.variableName)])).toBe(
      syntaxClass("function"),
    );
  });
});

describe("tokens.css", () => {
  for (const color of syntaxColors) {
    it(`sets --syntax-${color} and colors .${syntaxClass(color)} with it`, () => {
      expect(css).toContain(`\n  --syntax-${color}: `);
      expect(css).toContain(`\n.${syntaxClass(color)} {\n  color: var(--syntax-${color});\n}`);
    });
  }
});
