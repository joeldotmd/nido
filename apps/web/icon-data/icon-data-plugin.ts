// Build-time only: generates the icon data files from the installed icon packages. `vite dev` and
// Storybook serve them from memory; `vite build` emits them. The browser learns their folder from
// `virtual:nido-icon-data`.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Plugin } from "vite";
import type { IconLibraryId } from "@nido/core/icon-roles";
import { hugeiconsLibrary, lucideLibrary, solarLibrary } from "./extract-icons.ts";
import { isRecord } from "../../../packages/ui/src/is-record.ts";
import { buildIconDataFiles, parseSynonyms } from "./icon-data-files.ts";

const VIRTUAL_ID = "virtual:nido-icon-data";
const RESOLVED_VIRTUAL_ID = `\0${VIRTUAL_ID}`;
const SYNONYMS_FILE = path.join(import.meta.dirname, "icon-synonyms.txt");
// The generator's own code, and the format it writes, are inputs of the data version.
const OWN_SOURCES = [
  ...["extract-icons.ts", "icon-data-files.ts", "icon-data-plugin.ts"].map((file) =>
    path.join(import.meta.dirname, file),
  ),
  path.join(
    import.meta.dirname,
    "..",
    "..",
    "..",
    "packages",
    "ui",
    "src",
    "icons",
    "icon-data-types.ts",
  ),
];
const PACKAGES = [
  "@hugeicons/core-free-icons",
  "lucide-react",
  "@solar-icons/react",
  "lucide-static",
] as const;

// The icon libraries Nido draws with belong to `@nido/ui`; `lucide-static`, build-time only, is Web's.
const UI_PACKAGE = path.join(import.meta.dirname, "..", "..", "..", "packages", "ui");
const packageDir = (name: (typeof PACKAGES)[number]) =>
  path.join(
    name === "lucide-static" ? path.join(import.meta.dirname, "..") : UI_PACKAGE,
    "node_modules",
    name,
  );

function packageInfo(name: (typeof PACKAGES)[number]): { version: string; license: string } {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(packageDir(name), "package.json"), "utf8"),
  );
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    !("version" in manifest) ||
    !("license" in manifest) ||
    typeof manifest.version !== "string" ||
    typeof manifest.license !== "string"
  ) {
    throw new Error(`${name}: package.json has no version or license.`);
  }
  return { version: manifest.version, license: manifest.license };
}

/** 12 hex characters of a SHA-256 over every input, so any change gives every file a new name. */
export function dataVersion(): string {
  const hash = createHash("sha256");
  for (const name of PACKAGES) hash.update(`${name}@${packageInfo(name).version}\n`);
  for (const file of [SYNONYMS_FILE, ...OWN_SOURCES]) hash.update(readFileSync(file));
  return hash.digest("hex").slice(0, 12);
}

const importFile = (file: string): Promise<unknown> => import(pathToFileURL(file).href);

async function importModule(file: string): Promise<Record<string, unknown>> {
  const module = await importFile(file);
  if (!isRecord(module)) throw new Error(`${file} isn't a module.`);
  return module;
}

const isTagLists = (value: unknown): value is Record<string, string[]> =>
  isRecord(value) &&
  Object.values(value).every(
    (tags) => Array.isArray(tags) && tags.every((tag) => typeof tag === "string"),
  );

async function solarStyle(
  style: "linear" | "bold",
  keep: (name: string) => boolean,
): Promise<Map<string, unknown>> {
  const dir = path.join(packageDir("@solar-icons/react"), "dist", "icons", style);
  const names = readdirSync(dir)
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => file.slice(0, -".mjs".length))
    .filter(keep);
  const modules = await Promise.all(
    names.map((name) => importModule(path.join(dir, `${name}.mjs`))),
  );
  return new Map(names.map((name, index) => [name, Object.values(modules[index] ?? {})[0]]));
}

/**
 * Every generated file, by its path in the version folder. `keep` picks icons by library and main
 * name before they're imported, so a test can generate only the icons it checks and skip importing
 * about 11,000 modules.
 */
export async function generateIconDataFiles(
  keep: (library: IconLibraryId, name: string) => boolean = () => true,
): Promise<Map<string, string>> {
  const hugeiconsRoot = path.join(packageDir("@hugeicons/core-free-icons"), "dist", "esm");
  const hugeiconsIndex = path.join(hugeiconsRoot, "index.js");
  const lucideRoot = path.join(packageDir("lucide-react"), "dist", "esm");
  const tags: unknown = JSON.parse(
    readFileSync(path.join(packageDir("lucide-static"), "tags.json"), "utf8"),
  );
  if (!isTagLists(tags)) throw new Error("lucide-static/tags.json isn't a map of tag lists.");

  const [hugeicons, lucide, linear, bold] = await Promise.all([
    hugeiconsLibrary(
      readFileSync(hugeiconsIndex, "utf8"),
      packageInfo("@hugeicons/core-free-icons"),
      (file) => importFile(path.join(hugeiconsRoot, `${file}.js`)),
      (name) => keep("hugeicons", name),
    ),
    lucideLibrary(
      readFileSync(path.join(lucideRoot, "lucide-react.mjs"), "utf8"),
      packageInfo("lucide-react"),
      (file) => importFile(path.join(lucideRoot, "icons", `${file}.mjs`)),
      tags,
      (name) => keep("lucide", name),
    ),
    solarStyle("linear", (name) => keep("solar", name)),
    solarStyle("bold", (name) => keep("solar", name)),
  ]);
  const solar = solarLibrary(packageInfo("@solar-icons/react"), linear, bold);
  return buildIconDataFiles(
    [hugeicons, lucide, solar],
    parseSynonyms(readFileSync(SYNONYMS_FILE, "utf8")),
  );
}

export function nidoIconData(): Plugin {
  const version = dataVersion();
  let files: Promise<Map<string, string>> | undefined;
  const generated = () => (files ??= generateIconDataFiles());

  return {
    name: "nido-icon-data",
    resolveId: (id) => (id === VIRTUAL_ID ? RESOLVED_VIRTUAL_ID : undefined),
    load: (id) =>
      id === RESOLVED_VIRTUAL_ID
        ? `export const ICON_DATA_BASE = import.meta.env.BASE_URL + ${JSON.stringify(`icon-data/${version}/`)};`
        : undefined,
    configureServer(server) {
      const prefix = `${server.config.base}icon-data/`;
      server.middlewares.use((request, response, next) => {
        const url = request.url?.split("?")[0];
        if (url === undefined || !url.startsWith(prefix)) return next();
        const [requestVersion, ...rest] = decodeURIComponent(url.slice(prefix.length)).split("/");
        if (requestVersion !== version) {
          response.statusCode = 404;
          response.end();
          return;
        }
        generated().then((all) => {
          const body = all.get(rest.join("/"));
          response.statusCode = body === undefined ? 404 : 200;
          if (body !== undefined) response.setHeader("content-type", "application/json");
          response.end(body);
        }, next);
      });
    },
    async generateBundle() {
      for (const [file, source] of await generated()) {
        this.emitFile({ type: "asset", fileName: `icon-data/${version}/${file}`, source });
      }
    },
  };
}
