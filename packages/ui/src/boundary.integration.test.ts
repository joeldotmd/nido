import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// The repo has no ESLint, so this test keeps the package's imports in line: no app, by package name
// or relative path, and no Chats, which builds on this package. Core comes only as types, which are
// erased from the bundle, and only from the entries in its `exports`. The one exception is
// `@nido/core/icon-roles`: it imports nothing, and the Web app already loads it in the browser. The
// Web app's own Core rule (`core-contract-boundary.test.ts`) doesn't read this package. Specifiers
// are read, never resolved.

const repoRoot = path.resolve(import.meta.dir, "../../..");
const packageRoot = "packages/ui";

const coreEntries = new Set(
  Object.keys(
    JSON.parse(readFileSync(path.join(repoRoot, "packages/core/package.json"), "utf8")).exports,
  ).map((entry) => (entry === "." ? "@nido/core" : `@nido/core/${entry.slice(2)}`)),
);

// The Core entry whose code the package may import.
const coreCodeEntries = new Set(["@nido/core/icon-roles"]);

const appPackages = [...new Bun.Glob("apps/*/package.json").scanSync({ cwd: repoRoot })].map(
  (manifest) => JSON.parse(readFileSync(path.join(repoRoot, manifest), "utf8")).name as string,
);

// Matches static and side-effect imports, `export … from`, `import()`, `require()` and CSS
// `@import`, in any quotes. A match inside a comment or string counts too, which only adds imports,
// so the test fails safe.
const importPattern =
  /(?:\b(?:import|export)\s+(type\s+)?(?:[^;"'`]*?\bfrom\s*)?|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;

// Every JavaScript and TypeScript module extension, and the stylesheets.
const scannedFiles = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,css}";

function isPackage(specifier: string, name: string): boolean {
  return specifier === name || specifier.startsWith(`${name}/`);
}

/** The rule `specifier`, imported from `file` (a repository path with `/`), breaks. */
function brokenRule(file: string, specifier: string, typeOnly: boolean): string | undefined {
  if (specifier.startsWith(".")) {
    const target = path.posix.join(path.posix.dirname(file), specifier);
    if (!target.startsWith(`${packageRoot}/`)) return "relative path out of packages/ui";
  }
  if (appPackages.some((app) => isPackage(specifier, app))) return "an app";
  if (isPackage(specifier, "@nido/chats")) return "Chats";
  if (isPackage(specifier, "@nido/core")) {
    if (!coreEntries.has(specifier)) return "Core internal, not an entry in Core's exports";
    if (!typeOnly && !coreCodeEntries.has(specifier)) return "Core code, not `import type`";
  }
  return undefined;
}

/** What breaks the rules in `file`, one line per import. */
function violations(file: string, source: string): string[] {
  return [...source.matchAll(importPattern)].flatMap((match) => {
    const specifier = match[2] as string;
    const rule = brokenRule(file, specifier, match[1] !== undefined);
    return rule ? [`${file} imports ${specifier}: ${rule}`] : [];
  });
}

const file = `${packageRoot}/src/file.ts`;

describe("UI import rules", () => {
  test.each([
    'import { Button } from "@nido/web/src/components/ui/button";',
    'import { route } from "../../../apps/web/src/routes/router";',
    'const api = await import("@nido/api");',
    "const { start } = require(`@nido/daemon`);",
    'import type { Thread } from "@nido/chats/contract";',
    'export { StepRow } from "@nido/chats/screens";',
    'import { readNest } from "@nido/core/src/content/read";',
    'import { readNest } from "../../core/src/content/read";',
    'import { SURFACE_STYLE_VALUES } from "@nido/core/setting-choices";',
    'import { type ThemeId } from "@nido/core/settings-contract";',
    '@import "../../../apps/web/styles/globals.css";',
  ])("breaks a rule with: %s", (source) => {
    expect(violations(file, source)).toHaveLength(1);
  });

  test.each([
    'import type { ThemeId } from "@nido/core/settings-contract";',
    'export type { ThemeId } from "@nido/core/settings-contract";',
    'import { bundledThemes } from "./themes";',
    'import { ICON_ROLES } from "@nido/core/icon-roles";',
    'import { useState } from "react";',
    'const load = () => import("@fontsource-variable/inter/index.css");',
  ])("keeps the rules with: %s", (source) => {
    expect(violations(file, source)).toEqual([]);
  });

  test("every file in the package keeps the rules", () => {
    const files = [
      ...new Bun.Glob(scannedFiles).scanSync({ cwd: path.join(repoRoot, packageRoot) }),
    ]
      .map((found) => `${packageRoot}/${found.split(path.sep).join("/")}`)
      .filter((found) => !found.includes("/node_modules/"))
      // This file quotes broken imports as examples.
      .filter((found) => found !== `${packageRoot}/src/boundary.integration.test.ts`);
    expect(files).toContain(`${packageRoot}/src/index.ts`);
    expect(files).toContain(`${packageRoot}/src/tokens.css`);

    const offenders = files.flatMap((found) =>
      violations(found, readFileSync(path.join(repoRoot, found), "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
