import { expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import * as reading from "./index.js";
import * as writing from "./versioning-write.js";

// The repo has no ESLint, so this test makes sure only the monitor writes saved versions. A second
// writer could damage a history that the monitor is saving to.

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const versioning = "packages/core/src/versioning/";
const writingModules = new Set([
  "history-state",
  "history-status",
  "history-store",
  "housekeeping",
  "lookup-file",
  "own-access",
  "save-nest",
  "save-snapshot",
  "versioning-context",
  "versioning-write",
  "writer-lock",
]);

// A match inside a comment or string counts too, which only makes the test stricter.
const importPattern =
  /(?:\b(?:import|export)\s+(?:type\s+)?(?:[^;"'`]*?\bfrom\s*)?|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
const moduleFile = /\.[cm]?[jt]sx?$/;

/** List modules under `folder` by repository path. Scanning installed packages would add seconds. */
async function modulesUnder(folder: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(path.join(repoRoot, folder), { withFileTypes: true })) {
    const name = `${folder}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      found.push(...(await modulesUnder(name)));
    } else if (moduleFile.test(entry.name)) {
      found.push(name);
    }
  }
  return found;
}

/** Whether `specifier`, imported from `file` (a repository path with "/"), can write versions. */
function importsWriting(file: string, specifier: string): boolean {
  if (specifier === "@nido/core/versioning-write") return true;
  const target = specifier.startsWith(".")
    ? path.posix.join(path.posix.dirname(file), specifier)
    : specifier.replace(/^@nido\/core\//, "packages/core/");
  if (!target.startsWith(versioning)) return false;
  return writingModules.has(target.slice(versioning.length).replace(moduleFile, ""));
}

function violations(file: string, source: string): string[] {
  if (file.startsWith("apps/daemon/") || file.startsWith(versioning)) return [];
  return [...source.matchAll(importPattern)]
    .map((match) => match[1] ?? "")
    .filter((specifier) => importsWriting(file, specifier))
    .map((specifier) => `${file} imports ${specifier}`);
}

test.each([
  ["apps/api/src/a.ts", 'import { openVersioning } from "@nido/core/versioning-write";'],
  ["apps/cli/src/a.ts", 'const all = await import("@nido/core/versioning-write");'],
  ["apps/web/src/a.tsx", 'import type { SnapshotInput } from "@nido/core/versioning-write";'],
  ["packages/chats/src/a.ts", 'export * from "../../core/src/versioning/versioning-write";'],
  ["packages/core/src/index.ts", 'export { openHistory } from "./versioning/history-store.js";'],
  ["packages/core/src/a/b.ts", 'const all = require("../versioning/save-snapshot");'],
])("%s can't write versions with: %s", (file, source) => {
  expect(violations(file, source)).toHaveLength(1);
});

test.each([
  ["apps/daemon/src/a.ts", 'import { openVersioning } from "@nido/core/versioning-write";'],
  ["apps/api/src/a.ts", 'import { openVersioningForReading } from "@nido/core/versioning";'],
  ["packages/core/src/a.ts", 'import { VersioningError } from "./versioning/index.js";'],
])("%s may use: %s", (file, source) => {
  expect(violations(file, source)).toEqual([]);
});

// It reads every source file, which can take seconds on a busy computer.
test("only the monitor imports what writes versions", async () => {
  const files = [...(await modulesUnder("apps")), ...(await modulesUnder("packages"))];
  expect(files).toContain("apps/daemon/src/index.ts");
  expect(files).toContain("packages/core/src/index.ts");
  const found: string[] = [];
  for (const file of files) {
    found.push(...violations(file, await readFile(path.join(repoRoot, file), "utf8")));
  }
  expect(found).toEqual([]);
}, 30_000);

test("the entry for reading offers nothing that writes", () => {
  const names = Object.keys(writing);
  expect(names).toContain("saveSnapshot");
  expect(Object.keys(reading).filter((name) => names.includes(name))).toEqual([]);
});
