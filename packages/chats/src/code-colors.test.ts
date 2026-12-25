import { loadCodeLanguage } from "@nido/ui/syntax";
import { describe, expect, it } from "bun:test";
import { codeColors, streamingCodeColors } from "./screens/code-colors";

function ask(plugin: typeof codeColors, code: string, language = "python") {
  const result = plugin.highlight({ code, language, themes: ["nido", "nido"] });
  if (!result) throw new Error("The plugin colors a loaded language at once.");
  return result.tokens;
}

describe("codeColors", () => {
  it("colors only the new tail while a reply streams, and the whole block once it ends", async () => {
    await loadCodeLanguage("python");
    const start = "def first():\n    return 1\n\ndef sec";
    const code = `${start}ond():\n    return 2`;
    const before = ask(streamingCodeColors, start);
    const streamed = ask(streamingCodeColors, code);
    // The finished lines are the same objects: only the last line was colored again.
    for (let line = 0; line < 3; line++) expect(streamed[line]).toBe(before[line]!);
    // When the reply ends, the same block is colored from scratch, to the same colors.
    const ended = ask(codeColors, code);
    expect(ended).not.toBe(streamed);
    expect(ended[0]).not.toBe(streamed[0]!);
    // Real colors, so the comparison below can't pass on plain lines.
    expect(ended[0]).toContainEqual({ content: "def", color: "var(--syntax-keyword)" });
    expect(ended).toEqual(streamed);
    // Drawn again after that, it keeps its result.
    expect(ask(codeColors, code)).toBe(ended);
  });

  it("gives a grammar's colors through the callback once it has loaded", async () => {
    const code = "fn main() {}";
    const tokens = await new Promise<unknown>((resolve) => {
      const first = codeColors.highlight(
        { code, language: "rust", themes: ["nido", "nido"] },
        (r) => resolve(r.tokens),
      );
      if (first?.tokens.some((line) => line.some((token) => token.color))) resolve(first.tokens);
    });
    expect(tokens).toEqual(ask(codeColors, code, "rust"));
    expect(ask(codeColors, code, "rust")[0]).toContainEqual({
      content: "fn",
      color: "var(--syntax-keyword)",
    });
  });
});
