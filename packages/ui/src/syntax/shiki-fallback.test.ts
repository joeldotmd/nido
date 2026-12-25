import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import { syntaxColors } from "./highlighter";
import { findCodeLanguage } from "./languages";
import { isShikiLanguage, shikiScopeColors, shikiSyntaxTheme } from "./shiki-fallback";
import { shikiLanguageNames } from "./shiki-languages";

const css = readFileSync(path.join(import.meta.dirname, "../tokens.css"), "utf8");

describe("shikiScopeColors", () => {
  it("gives every mapped scope a color that tokens.css sets", () => {
    for (const [scopes, color] of shikiScopeColors) {
      expect(scopes.length).toBeGreaterThan(0);
      expect(syntaxColors).toContain(color);
      expect(css).toContain(`\n  --syntax-${color}: `);
    }
  });

  it("maps each scope once", () => {
    const scopes = shikiScopeColors.flatMap(([list]) => list);
    expect(new Set(scopes).size).toBe(scopes.length);
  });

  it("colors only with the --syntax-* variables", () => {
    expect(shikiSyntaxTheme.fg).toBe("var(--syntax-text)");
    for (const { settings } of shikiSyntaxTheme.settings) {
      expect(settings.foreground).toMatch(/^var\(--syntax-[a-z]+\)$/);
    }
  });
});

describe("isShikiLanguage", () => {
  it("knows the languages CodeMirror lacks, by ID or alias, case ignored", () => {
    for (const name of [
      "prisma",
      "Vue",
      "angular-html",
      "liquid",
      "jinja",
      "less",
      "wasm",
      "gql",
    ]) {
      expect(isShikiLanguage(name)).toBe(true);
    }
  });

  it("leaves out plain text and every name CodeMirror knows", () => {
    for (const name of ["text", "txt", "plaintext", "ansi", "", undefined]) {
      expect(isShikiLanguage(name)).toBe(false);
    }
    for (const name of shikiLanguageNames.flatMap((line) => line.split(" "))) {
      expect(findCodeLanguage(name)).toBeNull();
    }
    for (const name of ["ts", "bash", "zsh", "python", "sql", "yaml", "dockerfile"]) {
      expect(isShikiLanguage(name)).toBe(false);
    }
  });
});
