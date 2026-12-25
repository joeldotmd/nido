import path from "node:path";
import { describe, expect, it } from "bun:test";
import { codeLines, plainCodeLines } from "./code-lines";
import type { CodeLines } from "./highlight";
import { codeLanguages, findCodeLanguage } from "./languages";
import { shikiLanguageNames } from "./shiki-languages";
import { shikiRequested } from "./shiki-lines";

describe("codeLines", () => {
  it("gives plain lines for a language no one colors", () => {
    expect(codeLines("a\nb", "unknown-language")).toEqual(plainCodeLines("a\nb"));
    expect(plainCodeLines("a\nb")).toEqual([[{ content: "a" }], [{ content: "b" }]]);
  });
});

/** The first colors `codeLines` gives `code`: at once, or once its grammar has loaded. */
function colors(code: string, language: string, streaming = false): Promise<CodeLines> {
  return new Promise((resolve) => {
    const first = codeLines(code, language, { streaming }, resolve);
    if (first.some((line) => line.some((token) => token.color))) resolve(first);
  });
}

const prisma =
  "model User {\n  id    Int    @id @default(autoincrement())\n  email String @unique // sign-in\n}";

describe("the Shiki fallback", () => {
  // First in this file's Shiki tests: once Shiki has loaded, nothing could show it didn't.
  it("never loads Shiki for a language CodeMirror has, or for plain text", () => {
    const names = codeLanguages.flatMap((lang) => [lang.name, ...lang.aliases, ...lang.extensions]);
    // Without `done`, no grammar loads: the package's test files share one process, and
    // `highlight.test.ts` needs TypeScript's grammar not loaded yet, in any file order.
    for (const name of [...names, "text", "plaintext", "ansi", "unknown-language"]) {
      codeLines("a = 1", name);
    }
    expect(shikiRequested()).toBe(false);
  });

  it("colors a Prisma block with the --syntax-* variables, once Shiki has loaded", async () => {
    const plain = codeLines(prisma, "prisma");
    expect(plain.flat().every((token) => token.color === undefined)).toBe(true);
    const lines = await colors(prisma, "prisma");
    expect(shikiRequested()).toBe(true);
    expect(lines.map((line) => line.map((token) => token.content).join(""))).toEqual(
      prisma.split("\n"),
    );
    expect(lines[0]).toContainEqual({ content: "model", color: "var(--syntax-keyword)" });
    expect(lines[2]).toContainEqual({ content: "// sign-in", color: "var(--syntax-comment)" });
    // A token carries only its color, and the default color is left out.
    for (const token of lines.flat()) {
      expect(Object.keys(token).sort()).toEqual(token.color ? ["color", "content"] : ["content"]);
      if (token.color) expect(token.color).toMatch(/^var\(--syntax-[a-z]+\)$/);
    }
  });

  it("knows a Shiki language by any case", async () => {
    const lines = await colors(prisma, " Prisma ");
    expect(lines[0]).toContainEqual({ content: "model", color: "var(--syntax-keyword)" });
  });

  it("colors Vue and Liquid too", async () => {
    const vue = await colors('<template>\n  <p v-if="ok">{{ name }}</p>\n</template>', "vue");
    expect(vue[0]).toContainEqual({ content: "template", color: "var(--syntax-tag)" });
    const liquid = await colors("{% if user %}\n  {{ user.name | upcase }}\n{% endif %}", "liquid");
    expect(liquid.flat().some((token) => token.color === "var(--syntax-keyword)")).toBe(true);
  });

  it("colors a streaming block as the finished one", async () => {
    let streamed: CodeLines = [];
    for (let end = 10; end <= prisma.length; end += 10) {
      streamed = await colors(prisma.slice(0, end), "prisma", true);
    }
    streamed = await colors(prisma, "prisma", true);
    expect(await colors(prisma, "prisma")).toEqual(streamed);
  });

  it("lists exactly the Shiki languages CodeMirror lacks", async () => {
    // Shiki is a dependency of @streamdown/code, so it resolves from there.
    const shikiCode = path.dirname(Bun.resolveSync("@streamdown/code", import.meta.dir));
    const shiki: { bundledLanguagesInfo: { id: string; aliases?: string[] }[] } = await import(
      Bun.resolveSync("shiki", shikiCode)
    );
    const plain = new Set(["text", "txt", "plaintext", "ansi"]);
    const expected = shiki.bundledLanguagesInfo
      .map((lang) => [lang.id, ...(lang.aliases ?? [])].map((name) => name.toLowerCase()))
      .filter((names) => !names.some((name) => plain.has(name) || findCodeLanguage(name)))
      .map((names) => names.join(" "));
    expect([...shikiLanguageNames]).toEqual(expected);
  });
});
