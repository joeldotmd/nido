import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { componentFiles, repoRoot } from "./testing/component-files";

// Component code takes its shadows from the shared values in tokens.css (`shadow-(--menu-shadow)`)
// or the named shadows (`shadow-nido-floating`), never from Tailwind's plain shadow classes
// (`shadow-md`) or a fixed one (`shadow-[0_1px_2px_black]`), because a style sets shadows through
// those values. A shadow's color and `shadow-none` are fine. Stories and tests are left out, and so
// is bare `shadow`, which reads like a word in text and settings values.

const tokens = readFileSync(path.join(repoRoot, "packages/ui/src/tokens.css"), "utf8");

/** The named shadows: each `--shadow-<name>` defined in tokens.css. */
const namedShadows = new Set([...tokens.matchAll(/--shadow-([\w-]+):/g)].map(([, name]) => name));
const plainScale = new Set(["2xs", "xs", "sm", "md", "lg", "xl", "2xl"]);

// A `shadow-…` or `inset-shadow-…` class, with any variant or `!` before it. `drop-shadow-…` is a
// filter, not a shadow, and isn't matched.
const classPattern = /(?<![\w-])(?:inset-)?shadow-([^\s"'`{}]+)/g;
// A CSS read of the plain scale: `var(--shadow-md)` or `var(--inset-shadow-sm)`.
const variablePattern = /var\(\s*--(?:inset-)?shadow-([\w-]+)\s*[,)]/g;

/** The plain shadow classes and variables in `source`. */
export function plainShadows(source: string): string[] {
  const found: string[] = [];
  for (const [match, value = ""] of source.matchAll(classPattern)) {
    // An opacity (`/50`) or a trailing `!` doesn't change which shadow it is.
    const shadow = value.replace(/!$/, "").replace(/\/[^/]*$/, "");
    if (plainScale.has(shadow) || shadow.startsWith("[")) found.push(match);
  }
  for (const [match, name = ""] of source.matchAll(variablePattern)) {
    if (!namedShadows.has(name)) found.push(match);
  }
  return found;
}

describe("plain shadow classes", () => {
  test("tokens.css names the shadows components use", () => {
    expect(namedShadows).toContain("nido-card");
    expect(namedShadows).toContain("nido-floating");
  });

  test("finds plain classes, fixed shadows and the plain scale's variables", () => {
    expect(plainShadows(`held && "relative z-10 shadow-md"`)).toEqual(["shadow-md"]);
    expect(plainShadows(`className="hover:shadow-lg sm:inset-shadow-sm shadow-xl/20"`)).toEqual([
      "shadow-lg",
      "inset-shadow-sm",
      "shadow-xl/20",
    ]);
    expect(plainShadows(`"border shadow-[0_1px_2px_black]"`)).toEqual(["shadow-[0_1px_2px_black]"]);
    expect(plainShadows("box-shadow: var(--shadow-sm);")).toEqual(["var(--shadow-sm)"]);
  });

  test("leaves shared values, named shadows, colors and none alone", () => {
    expect(
      plainShadows(
        `"shadow-(--menu-shadow) shadow-nido-floating max-sm:shadow-none shadow-black/10 drop-shadow-md" var(--shadow-nido-card)`,
      ),
    ).toEqual([]);
  });

  test("component code uses only shared values and named shadows", () => {
    const files = componentFiles();
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.flatMap((file) =>
      plainShadows(readFileSync(path.join(repoRoot, file), "utf8")).map(
        (match) => `${file}: ${match}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});

test("menu, submenu and dialog shadows draw their edge with --floating-edge", () => {
  const shadows = [...tokens.matchAll(/--(menu|dialog|submenu|context-submenu)-shadow:([^;]+);/g)];
  expect(new Set(shadows.map(([, name]) => name)).size).toBe(4);
  // A submenu may reuse another of these shadows.
  const edge = /^\s*(?:0 0 0 1px var\(--floating-edge\)|var\(--(?:menu|context-submenu)-shadow\)$)/;
  expect(shadows.filter(([, , value = ""]) => !edge.test(value)).map(([match]) => match)).toEqual(
    [],
  );
});
