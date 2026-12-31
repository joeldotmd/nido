import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { highlightCodeLines, loadCodeLanguage, type CodeLines } from "./highlight";
import { codeLanguages, findCodeLanguage } from "./languages";

const streaming = { streaming: true };

/** The color each piece of text takes, as `text=color` with the `var(--syntax-…)` left out. */
function colors(lines: CodeLines) {
  return lines.flatMap((line) =>
    line
      .filter((token) => token.color !== undefined && token.content.trim() !== "")
      .map(
        (token) =>
          `${token.content.trim()}=${token.color?.replace(/^var\(--syntax-(.*)\)$/, "$1")}`,
      ),
  );
}

describe("highlightCodeLines", () => {
  it("colors a known language with the editor's colors, after its grammar loads", async () => {
    const code = 'export const limit = 30; // minutes\nconst name = "nido";';
    // Before its grammar loads, a block has no colors yet; the plugin shows it plain meanwhile.
    expect(highlightCodeLines(code, "ts")).toBeNull();
    expect(await loadCodeLanguage("ts")).toBe(true);
    const lines = highlightCodeLines(code, "ts");
    expect(lines?.map((line) => line.map((token) => token.content).join(""))).toEqual(
      code.split("\n"),
    );
    expect(colors(lines ?? [])).toEqual(
      expect.arrayContaining(["export=keyword", "// minutes=comment", '"nido"=string']),
    );
  });

  it("colors a language from CodeMirror's older modes", async () => {
    expect(await loadCodeLanguage("bash")).toBe(true);
    const lines = highlightCodeLines('echo "$HOME" # where', "bash") ?? [];
    expect(colors(lines)).toEqual(expect.arrayContaining(["$HOME=variable", "# where=comment"]));
  });

  it("finds a language by its aliases and file extensions", () => {
    for (const [name, language] of [
      ["md", "Markdown"],
      ["patch", "diff"],
      ["svg", "XML"],
      ["env", "Properties files"],
      ["tsx", "TSX"],
      ["sh", "Shell"],
      ["PY", "Python"],
    ]) {
      expect(findCodeLanguage(name)?.name).toBe(language);
    }
    expect(findCodeLanguage("vue")).toBeNull();
    expect(findCodeLanguage("text")).toBeNull();
    expect(findCodeLanguage(undefined)).toBeNull();
  });

  it("names every language once and loads each one", async () => {
    const names = codeLanguages.map((language) => language.name);
    expect(new Set(names).size).toBe(names.length);
    for (const language of codeLanguages) {
      expect(findCodeLanguage(language.name)).toBe(language);
      for (const alias of language.aliases) expect(findCodeLanguage(alias)).not.toBeNull();
      expect(await loadCodeLanguage(language.name)).toBe(true);
      expect(highlightCodeLines("x = 1\n", language.name)).not.toBeNull();
    }
    // Loading grammars one at a time can take more than 5s on GitHub's Windows runners.
  }, 30_000);

  it("leaves a language without a grammar uncolored", async () => {
    expect(await loadCodeLanguage("vue")).toBe(false);
    expect(highlightCodeLines("<template></template>", "vue")).toBeNull();
  });

  it("colors only the new tail while a block streams in", async () => {
    await loadCodeLanguage("python");
    const start = "def first():\n    return 1\n\ndef sec";
    const before = highlightCodeLines(start, "python", streaming) ?? [];
    const after = highlightCodeLines(`${start}ond():\n    return "two"`, "python", streaming) ?? [];
    // The finished lines are the same objects as before: only the last line is colored again.
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    for (let line = 0; line < 3; line++) expect(after[line]).toBe(before[line]!);
    expect(after[3]).not.toBe(before[3]!);
    expect(colors(after)).toEqual(expect.arrayContaining(["def=keyword", '"two"=string']));
    // The same text again returns what was already colored.
    expect(highlightCodeLines(`${start}ond():\n    return "two"`, "python", streaming)).toBe(after);
  });

  it("backs Markdown up to the last blank line, where a block can change meaning", async () => {
    await loadCodeLanguage("md");
    const start = "# Title\n\nSome text\nmore";
    const before = highlightCodeLines(start, "md", streaming) ?? [];
    const after = highlightCodeLines(`${start}\n---`, "md", streaming) ?? [];
    expect(after[0]).toBe(before[0]!);
    expect(after[1]).toBe(before[1]!);
    // "Some text" turns into a heading once `---` arrives under it, so it's colored again.
    expect(after[2]).not.toBe(before[2]!);
  });

  it("colors a block streamed in small pieces the same as the whole block, once it ends", async () => {
    // Where coloring only the tail drifts: a reused CSS, YAML or Go tree parses differently, and a
    // later PHP or TSX line changes how earlier lines read.
    const tokensCss = readFileSync(join(import.meta.dir, "../tokens.css"), "utf8");
    const loading = tokensCss.indexOf("--motion-duration-loading");
    const samples: Record<string, string> = {
      // From 5 KB before `--motion-duration-loading`, and the first 4 KB of CI's workflow.
      css: tokensCss.slice(tokensCss.indexOf("\n", loading - 5000) + 1, loading + 600),
      yaml: readFileSync(
        join(import.meta.dir, "../../../../.github/workflows/ci.yml"),
        "utf8",
      ).slice(0, 4000),
      go: "package main\n\nfunc find(knownValues []string, value string) int {\n\tfor i := 0; i < len(knownValues); i++ {\n\t\tif knownValues[i] == value {\n\t\t\treturn i\n\t\t}\n\t}\n\treturn -1\n}\n",
      php: "<?php\n/*\n * Keeps the values it has seen.\n * Each one once.\n */\nfunction keep(array $values): array {\n  return array_unique($values);\n}\n",
      tsx: "const [state, setState] = useState<{\n  open: boolean;\n}>({ open: false });\nreturn <Panel open={state.open} />;\n",
      // Over 256 lines, so the older-mode runner reuses finished chunks of lines as it streams.
      bash: Array.from(
        { length: 300 },
        (_, i) => `echo "line ${i}" | tee -a "$LOG" # step ${i}`,
      ).join("\n"),
    };
    let seed = 7;
    const nextPiece = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return 1 + (seed % 8);
    };
    for (const [language, code] of Object.entries(samples)) {
      await loadCodeLanguage(language);
      for (let end = nextPiece(); end < code.length; end += nextPiece()) {
        highlightCodeLines(code.slice(0, end), language, streaming);
      }
      const ended = highlightCodeLines(code, language);
      // The same block drawn again, as when the reply above it changes, keeps its result.
      expect(highlightCodeLines(code, language)).toBe(ended);
      // Other blocks push it out of the recent ones, so the next call colors it from scratch.
      for (let other = 0; other < 10; other++) highlightCodeLines(`x${other}`, language);
      expect(ended, language).toEqual(highlightCodeLines(code, language));
    }
  }, 30_000);
});
