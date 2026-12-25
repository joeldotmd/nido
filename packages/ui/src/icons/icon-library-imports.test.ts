import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// Only `ui-icon-sources.ts` may import the UI icon libraries. The Web app's own test checks that
// the app imports none of them.
const packageSrc = path.resolve(import.meta.dir, "..");
const owner = "icons/ui-icon-sources.ts";
const pattern = /\b(?:from|import)\s*\(?\s*["'](?:@hugeicons\/|lucide-react|@solar-icons\/)/;

const files = [...new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: packageSrc })].map((found) =>
  found.split(path.sep).join("/"),
);
const importsLibraries = (file: string) =>
  pattern.test(readFileSync(path.join(packageSrc, file), "utf8"));

describe("UI icon library imports", () => {
  test("detects the libraries' imports in their owner", () => {
    expect(importsLibraries(owner)).toBe(true);
  });

  test("only the owner imports the libraries", () => {
    expect(files.filter((file) => file !== owner && importsLibraries(file))).toEqual([]);
  });
});
