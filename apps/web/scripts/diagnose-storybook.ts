import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { isRecord } from "../../../packages/ui/src/is-record.ts";

const baseUrl = process.env.STORYBOOK_URL ?? "http://127.0.0.1:6006";
const workspaceDirectory = path.resolve(import.meta.dirname, "..");
const configPath = path.join(workspaceDirectory, ".storybook", "main.ts");

const [cwd, realWorkspaceDirectory, configSource] = await Promise.all([
  realpath(process.cwd()),
  realpath(workspaceDirectory),
  readFile(configPath, "utf8"),
]);

console.log("cwd:", cwd);
console.log("web workspace:", realWorkspaceDirectory);
console.log(
  "diagnostic config present:",
  configSource.includes("nido-storybook-importer-diagnostics"),
);

const [indexResponse, importerResponse] = await Promise.all([
  fetch(`${baseUrl}/index.json`),
  fetch(`${baseUrl}/@id/__x00__virtual:/@storybook/builder-vite/storybook-stories.js`),
]);

if (!indexResponse.ok) {
  throw new Error(
    `Story index request failed: ${indexResponse.status} ${indexResponse.statusText}`,
  );
}
if (!importerResponse.ok) {
  throw new Error(
    `Story importer request failed: ${importerResponse.status} ${importerResponse.statusText}`,
  );
}

const index: unknown = await indexResponse.json();
const indexEntries = isRecord(index) && isRecord(index.entries) ? Object.values(index.entries) : [];
const importerCode = await importerResponse.text();

const storyImportPaths = new Set(
  indexEntries.flatMap((entry) =>
    isRecord(entry) && entry.type === "story" && typeof entry.importPath === "string"
      ? [entry.importPath]
      : [],
  ),
);

const importerPaths = new Set<string>();
for (const match of importerCode.matchAll(/^\s*"([^"]+)":\s*\(\)\s*=>\s*import\(/gm)) {
  const importPath = match[1];
  if (importPath) importerPaths.add(importPath);
}

const missingImporters = [...storyImportPaths].filter(
  (importPath) => !importerPaths.has(importPath),
);
const importerOnly = [...importerPaths].filter((importPath) => !storyImportPaths.has(importPath));

console.log("story index paths:", storyImportPaths.size);
console.log("importer map paths:", importerPaths.size);
console.log(
  "instrumented importer served:",
  importerCode.includes("Missing Storybook importer for"),
);

console.log("\nINDEX PATHS MISSING FROM IMPORTER MAP:");
console.log(missingImporters.length ? missingImporters.join("\n") : "(none)");

console.log("\nIMPORTER PATHS NOT IN INDEX:");
console.log(importerOnly.length ? importerOnly.join("\n") : "(none)");

console.log("\nIMPORT FUNCTION:");
const importFunction = importerCode.match(
  /export async function importFn\(path\) \{[\s\S]*?\n\}/,
)?.[0];
console.log(importFunction ?? "(not found)");
