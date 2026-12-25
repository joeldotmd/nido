import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { componentFiles, repoRoot } from "./testing/component-files";

// Component code takes its corners from the named shapes in tokens.css (`rounded-control`), never
// from Tailwind's plain radius classes (`rounded-md`) or a fixed number (`rounded-[4px]`): the
// plain classes follow shadcn's scale, which a style can change. Stories and tests are left out,
// and so is bare `rounded`, which reads like a word in comments.

const tokens = readFileSync(path.join(repoRoot, "packages/ui/src/tokens.css"), "utf8");

/** The named shapes: each `--radius-<name>` that reads a `--shape-*` value. */
const shapes = new Set(
  [...tokens.matchAll(/--radius-([\w-]+):\s*var\(--shape-/g)].map(([, name]) => name),
);
const allowed = new Set([...shapes, "full", "none"]);
const sides = ["t", "r", "b", "l", "s", "e", "tl", "tr", "br", "bl", "ss", "se", "es", "ee"];

// A `rounded-…` class, with any variant or `!` before it, up to the end of the class.
const classPattern = /(?<![\w-])rounded-([^\s"'`{}]+)/g;
// A CSS read of the plain scale: `var(--radius)` or `var(--radius-md)`.
const variablePattern = /var\(\s*--radius(?:-([\w-]+))?\s*[,)]/g;

/** The plain radius classes and variables in `source`. */
export function plainRadii(source: string): string[] {
  const found: string[] = [];
  for (const [match, value = ""] of source.matchAll(classPattern)) {
    const side = sides.find((prefix) => value.startsWith(`${prefix}-`));
    const shape = side === undefined ? value : value.slice(side.length + 1);
    if (!allowed.has(shape)) found.push(match);
  }
  for (const [match, name] of source.matchAll(variablePattern)) {
    if (name === undefined || !shapes.has(name)) found.push(match);
  }
  return found;
}

describe("plain radius classes", () => {
  test("tokens.css names the shapes components use", () => {
    expect(shapes).toContain("control");
    expect(shapes).toContain("placeholder");
  });

  test("finds plain classes, fixed numbers and the plain scale's variables", () => {
    expect(plainRadii(`cn("animate-pulse rounded-md", className)`)).toEqual(["rounded-md"]);
    expect(plainRadii(`className="rounded-t-xl sm:rounded-lg"`)).toEqual([
      "rounded-t-xl",
      "rounded-lg",
    ]);
    expect(plainRadii(`"size-4 rounded-[4px] border"`)).toEqual(["rounded-[4px]"]);
    expect(plainRadii("border-radius: var(--radius-sm);")).toEqual(["var(--radius-sm)"]);
    expect(plainRadii("border-radius: var(--radius);")).toEqual(["var(--radius)"]);
  });

  test("leaves named shapes, full and none alone", () => {
    expect(
      plainRadii(
        `"rounded-control rounded-t-sheet rounded-full data-open:rounded-none rounded-tab" var(--radius-nested)`,
      ),
    ).toEqual([]);
  });

  test("component code uses only named shapes", () => {
    const files = componentFiles();
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.flatMap((file) =>
      plainRadii(readFileSync(path.join(repoRoot, file), "utf8")).map(
        (match) => `${file}: ${match}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});
