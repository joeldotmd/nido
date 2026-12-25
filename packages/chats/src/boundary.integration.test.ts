import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";

// The repo has no ESLint, so this test keeps the package's imports in line:
// - every file: no Core internals (only the entries in Core's `exports`), no app, and no relative
//   path out of `packages/chats`;
// - the browser entries (contract, client, screens) never import the server;
// - the screens import only `@nido/ui`, the client logic, the contract's types, and outside
//   packages from npm (never another Nido package or a Node or Bun built-in);
// - the contract's guards import types only, so the browser never loads zod through them.
// - the replay runs in the browser too, so it imports types only.
// It reads import specifiers and never resolves them, so `@nido/ui` passes before that package
// exists.

const repoRoot = path.resolve(import.meta.dir, "../../..");
const packageRoot = "packages/chats";

const coreEntries = new Set(
  Object.keys(
    JSON.parse(readFileSync(path.join(repoRoot, "packages/core/package.json"), "utf8")).exports,
  ).map((entry) => (entry === "." ? "@nido/core" : `@nido/core/${entry.slice(2)}`)),
);

const appPackages = new Set(
  [...new Bun.Glob("apps/*/package.json").scanSync({ cwd: repoRoot })].map(
    (manifest) => JSON.parse(readFileSync(path.join(repoRoot, manifest), "utf8")).name as string,
  ),
);

const parts = ["contract", "server", "client", "screens", "testing"] as const;
type Part = (typeof parts)[number];
const browserParts = new Set<Part>(["contract", "client", "screens"]);

type Import = { specifier: string; typeOnly: boolean };

// Static `import`/`export … from`, side-effect imports, `import()` and `require()`, with the
// specifier in single, double or back quotes. A match inside a comment or string counts too, which
// only adds imports, so the test fails safe.
const importPattern =
  /(?:\b(?:import|export)\s+(type\s+)?(?:[^;"'`]*?\bfrom\s*)?|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;

// Every JavaScript and TypeScript module extension.
const moduleFiles = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";

function importsOf(source: string): Import[] {
  return [...source.matchAll(importPattern)].map((match) => ({
    specifier: match[2] as string,
    typeOnly: match[1] !== undefined,
  }));
}

/** The Chats part an import reaches, through `@nido/chats/<part>` or a relative path. */
function targetPart(file: string, specifier: string): Part | undefined {
  let inside: string | undefined;
  if (specifier.startsWith("@nido/chats/")) {
    inside = `src/${specifier.slice("@nido/chats/".length)}`;
  } else if (specifier.startsWith(".")) {
    inside = path.posix.relative(packageRoot, path.posix.join(path.posix.dirname(file), specifier));
  }
  const part = inside?.match(/^src\/([^/]+)/)?.[1];
  return parts.find((name) => name === part);
}

function partOf(file: string): Part | undefined {
  const part = path.posix.relative(packageRoot, file).match(/^src\/([^/]+)\//)?.[1];
  return parts.find((name) => name === part);
}

function isNidoPackage(specifier: string, name: string): boolean {
  return specifier === name || specifier.startsWith(`${name}/`);
}

function isBuiltinModule(specifier: string): boolean {
  return isBuiltin(specifier) || specifier === "bun" || specifier.startsWith("bun:");
}

/** The first rule `specifier`, imported from `file` (a repository path with `/`), breaks. */
function brokenRule(file: string, { specifier, typeOnly }: Import): string | undefined {
  if (specifier.startsWith(".")) {
    const target = path.posix.join(path.posix.dirname(file), specifier);
    if (!target.startsWith(`${packageRoot}/`)) return "relative path out of packages/chats";
  }
  if (isNidoPackage(specifier, "@nido/core") && !coreEntries.has(specifier)) {
    return "Core internal, not an entry in Core's exports";
  }
  if ([...appPackages].some((app) => isNidoPackage(specifier, app))) return "an app";

  if (file === `${packageRoot}/src/contract/guards.ts` && !typeOnly) {
    return "the contract's guards import types only";
  }
  if (file === `${packageRoot}/src/testing/replay.ts` && !typeOnly) {
    return "the replay imports types only";
  }

  const part = partOf(file);
  const target = targetPart(file, specifier);
  if (part && browserParts.has(part) && target === "server") {
    return "the browser entries never import the server";
  }
  if (part === "screens") {
    const outsidePackage =
      target === undefined &&
      !specifier.startsWith(".") &&
      !specifier.startsWith("@nido/") &&
      !isBuiltinModule(specifier);
    const allowed =
      target === "screens" ||
      target === "client" ||
      (target === "contract" && typeOnly) ||
      isNidoPackage(specifier, "@nido/ui") ||
      outsidePackage;
    if (!allowed) return "the screens import only @nido/ui, the client and the contract's types";
  }
  return undefined;
}

/** What breaks the rules in `file`, one line per import. */
function violations(file: string, source: string): string[] {
  return importsOf(source).flatMap((found) => {
    const rule = brokenRule(file, found);
    return rule ? [`${file} imports ${found.specifier}: ${rule}`] : [];
  });
}

const at = (part: string) => `${packageRoot}/src/${part}/file.ts`;

describe("Chats import rules", () => {
  test.each([
    [at("client"), 'import { readNest } from "@nido/core/src/content/read";'],
    [at("server"), 'import { readNest } from "../../../core/src/content/read";'],
    [at("server"), 'import type { Item } from "@nido/core/content/item";'],
    [at("server"), 'import { start } from "@nido/api";'],
    [at("server"), 'export { route } from "@nido/web/src/routes";'],
    [at("testing"), 'const daemon = await import("@nido/daemon");'],
    [at("client"), "const { engine } = await import(`../server/engine`);"],
    [at("screens"), "const fs = require(`node:fs`);"],
    [at("server"), 'import { route } from "../../../../apps/api/src/index";'],
    [at("contract"), 'import { engine } from "@nido/chats/server";'],
    [at("client"), 'import type { Engine } from "../server/engine";'],
    [at("screens"), 'import "../server";'],
    [at("screens"), 'import { threadSchema } from "@nido/chats/contract";'],
    [at("screens"), 'import { type Thread } from "../contract/thread";'],
    [at("screens"), 'import { fakeAgent } from "@nido/chats/testing";'],
    [at("screens"), 'import { ICON_ROLES } from "@nido/core/icon-roles";'],
    [at("screens"), 'import { Button } from "@nido/web/src/components/ui/button";'],
    [at("screens"), 'import { readFile } from "node:fs/promises";'],
    [at("screens"), 'import path from "path";'],
    [at("screens"), 'import { file } from "bun";'],
    [`${packageRoot}/src/contract/guards.ts`, 'import { z } from "zod";'],
    [`${packageRoot}/src/contract/guards.ts`, 'import { ThreadHeadSchema } from "./thread";'],
    [`${packageRoot}/src/testing/replay.ts`, 'import path from "node:path";'],
  ])("%s breaks a rule with: %s", (file, source) => {
    expect(violations(file, source)).toHaveLength(1);
  });

  test.each([
    [at("server"), 'import type { NidoSettings } from "@nido/core/settings-contract";'],
    [at("server"), 'import { useTemporaryHome } from "@nido/core/testing";'],
    [at("server"), 'import { spawn } from "node:child_process";'],
    [at("server"), 'import type { Thread } from "../contract/thread";'],
    [at("server"), 'import { fakeAgent } from "@nido/chats/testing";'],
    [at("testing"), 'import { engine } from "../server/engine";'],
    [at("client"), 'import { threadSchema } from "@nido/chats/contract";'],
    [at("screens"), 'import { Button } from "@nido/ui";'],
    [at("screens"), 'import { UiIcon } from "@nido/ui/icons";'],
    [at("screens"), 'import { timeline } from "@nido/chats/client";'],
    [at("screens"), 'import { rows } from "../client/rows";'],
    [at("screens"), 'import type { Thread } from "@nido/chats/contract";'],
    [at("screens"), 'export type { Thread } from "../contract/thread";'],
    [at("screens"), 'import { StepRow } from "./StepRow";'],
    [at("screens"), 'import { useState } from "react";'],
    [at("screens"), 'import bunyan from "bunyan";'],
    [`${packageRoot}/src/contract/guards.ts`, 'import type { ThreadHead } from "./thread";'],
    [`${packageRoot}/src/testing/replay.ts`, 'import type { ChatsEvent } from "../contract";'],
    [at("client"), 'import { isThreadHead } from "@nido/chats/contract/guards";'],
  ])("%s keeps the rules with: %s", (file, source) => {
    expect(violations(file, source)).toEqual([]);
  });

  test.each(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"])(
    "the package scan reads .%s files",
    (extension) => {
      expect(new Bun.Glob(moduleFiles).match(`src/screens/Row.${extension}`)).toBe(true);
    },
  );

  test("every file in the package keeps the rules", () => {
    const files = [...new Bun.Glob(moduleFiles).scanSync({ cwd: path.join(repoRoot, packageRoot) })]
      .map((file) => `${packageRoot}/${file.split(path.sep).join("/")}`)
      .filter((file) => !file.includes("/node_modules/"))
      // This file quotes broken imports as examples.
      .filter((file) => file !== `${packageRoot}/src/boundary.integration.test.ts`);
    for (const part of parts) expect(files).toContain(`${packageRoot}/src/${part}/index.ts`);

    const offenders = files.flatMap((file) =>
      violations(file, readFileSync(path.join(repoRoot, file), "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
