import { describe, expect, test } from "bun:test";
import { namedDotfiles, pathPattern } from "./path-pattern.js";

function matches(pattern: string, path: string, caseSensitive = true): boolean {
  const found = pathPattern(pattern, { caseSensitive });
  if (found.status === "invalid") throw new Error(`${pattern}: ${found.problem}`);
  return found.matches(path);
}

describe("path patterns", () => {
  test("match the whole path only when the pattern contains a slash", () => {
    const cases: [pattern: string, path: string, expected: boolean][] = [
      ["*.pdf", "seed-list.pdf", true],
      ["*.pdf", "garden/seed-list.pdf", true],
      ["*.pdf", "garden.pdf/notes.txt", false],
      ["garden", "home/garden", true],
      ["src/**/*.ts", "src/cart.ts", true],
      ["src/**/*.ts", "src/shop/cart.ts", true],
      ["src/**/*.ts", "app/src/cart.ts", false],
      ["src/*.ts", "src/shop/cart.ts", false],
      ["src/**", "src", false],
      ["./src/*.ts", "src/cart.ts", true],
      ["./*.ts", "cart.ts", true],
      ["./*.ts", "src/cart.ts", false],
      ["{src,app}/*.{ts,tsx}", "app/cart.tsx", true],
      ["file-?.txt", "file-1.txt", true],
      ["file-[ab].txt", "file-b.txt", true],
      ["file-[!ab].txt", "file-b.txt", false],
      ["seed list*.pdf", "garden/seed list 2.pdf", true],
      ["*", ".env", true],
      ["**/*.yml", ".github/ci.yml", true],
    ];
    for (const [pattern, path, expected] of cases) {
      expect([pattern, path, matches(pattern, path)]).toEqual([pattern, path, expected]);
    }
  });

  test("match composed and decomposed accents but keep accents significant", () => {
    expect(matches("résumé*", "re\u0301sume\u0301.txt")).toBe(true);
    expect(matches("re\u0301sume\u0301*", "résumé.txt")).toBe(true);
    expect(matches("resume*", "résumé.txt")).toBe(false);
  });

  test("respect the case sensitivity setting", () => {
    expect(matches("*.pdf", "Plan.PDF", true)).toBe(false);
    expect(matches("*.pdf", "Plan.PDF", false)).toBe(true);
    expect(matches("SRC/[A-C]*", "src/cart.ts", false)).toBe(true);
  });

  test("report why each invalid pattern fails", () => {
    const problems = {
      "": "empty",
      "./": "empty",
      "/src/*.ts": "leading-slash",
      "!*.ts": "leading-exclamation-mark",
      "src/": "trailing-slash",
      "src\\*.ts": "backslash",
      "../*.ts": "parent-folder",
      "src/../*.ts": "parent-folder",
      "src/[ab*": "unclosed-bracket",
      "*.{ts,tsx": "unclosed-brace",
    } as const;
    for (const [pattern, problem] of Object.entries(problems)) {
      expect(pathPattern(pattern, { caseSensitive: true })).toEqual({ status: "invalid", problem });
    }
    expect(matches("notes..*", "notes..txt")).toBe(true);
  });
});

test.each([
  ["src/**", []],
  ["**/*.{ts,.tsx}", []],
  ["file{.ts,.js}", []],
  ["./notes/*.md", []],
  [".github/**", [".github"]],
  ["**/.env*", [".env", ".env.local"]],
  ["{src,.github}/**", [".github"]],
  [".{github,env}", [".env", ".github"]],
  ["{.en,.np}v", [".env", ".env.local"]],
  ["{src,.git}/**", []],
  [".*", [".env", ".env.local", ".github"]],
])("identifies dotfile names in %s", (pattern, names) => {
  const named = namedDotfiles([pattern], { caseSensitive: true });
  expect([".env", ".env.local", ".github"].filter(named)).toEqual(names);
});
