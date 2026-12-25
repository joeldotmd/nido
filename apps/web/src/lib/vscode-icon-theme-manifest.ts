import { isRecord } from "../../../../packages/ui/src/is-record.ts";
import type { FilesystemIconResolutionOptions } from "./filesystem-icon-resolution-options.ts";

/**
 * The normalized lookup tables of a VS Code-compatible icon theme manifest. Theme-specific metadata
 * stays with each theme's adapter.
 */
export type IconThemeMappings = IconThemeLayer & { light: IconThemeLayer };

type IconThemeLayer = {
  file?: string;
  folder?: string;
  folderExpanded?: string;
  rootFolder?: string;
  rootFolderExpanded?: string;
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  languageIds: Record<string, string>;
  folderNames: Record<string, string>;
  folderNamesExpanded: Record<string, string>;
  rootFolderNames: Record<string, string>;
  rootFolderNamesExpanded: Record<string, string>;
};

type DefaultIconKey = "file" | "folder" | "folderExpanded" | "rootFolder" | "rootFolderExpanded";

const emptyRecord: Record<string, unknown> = {};

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : emptyRecord;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function normalizeKey(value: string): string {
  return value.toLowerCase().replaceAll("\\", "/");
}

function normalizeStringMap(value: unknown): Record<string, string> {
  // No prototype: user file names such as `constructor` must not hit Object members.
  const result: Record<string, string> = Object.create(null);
  for (const [key, entry] of Object.entries(asRecord(value))) {
    if (typeof entry === "string") result[normalizeKey(key)] = entry;
  }
  return result;
}

function readLayer(value: unknown): IconThemeLayer {
  const record = asRecord(value);
  return {
    file: optionalString(record.file),
    folder: optionalString(record.folder),
    folderExpanded: optionalString(record.folderExpanded),
    rootFolder: optionalString(record.rootFolder),
    rootFolderExpanded: optionalString(record.rootFolderExpanded),
    fileNames: normalizeStringMap(record.fileNames),
    fileExtensions: normalizeStringMap(record.fileExtensions),
    languageIds: normalizeStringMap(record.languageIds),
    folderNames: normalizeStringMap(record.folderNames),
    folderNamesExpanded: normalizeStringMap(record.folderNamesExpanded),
    rootFolderNames: normalizeStringMap(record.rootFolderNames),
    rootFolderNamesExpanded: normalizeStringMap(record.rootFolderNamesExpanded),
  };
}

export function getIconThemeMappings(manifest: unknown): IconThemeMappings {
  const record = asRecord(manifest);
  return { ...readLayer(record), light: readLayer(record.light) };
}

function layersFor(
  mappings: IconThemeMappings,
  appearance: FilesystemIconResolutionOptions["appearance"],
): IconThemeLayer[] {
  return appearance === "light" ? [mappings.light, mappings] : [mappings];
}

function defaultIcon(layers: IconThemeLayer[], key: DefaultIconKey): string | null {
  for (const layer of layers) {
    const iconId = layer[key];
    if (iconId) return iconId;
  }
  return null;
}

/**
 * Lookup keys, most specific first: each parent-qualified suffix of the relative path
 * (`.github/workflows`), then the basename. They're only compared with manifest associations, never
 * turned into URLs.
 */
function nameKeys(name: string, relativePath: string | undefined): string[] {
  const segments = normalizeKey(relativePath || name)
    .split("/")
    .filter((segment) => segment && segment !== ".");
  return segments.map((_, index) => segments.slice(index).join("/"));
}

/**
 * The theme format's order: file name (qualified paths before the basename), compound extensions
 * longest first, language ID, then the default file icon. The `light` override wins only within a
 * step, so a more specific match always outranks it.
 */
export function resolveFileIconId(
  mappings: IconThemeMappings,
  name: string,
  options: FilesystemIconResolutionOptions = {},
): string | null {
  const keys = nameKeys(name, options.relativePath);
  const layers = layersFor(mappings, options.appearance);

  for (const key of keys) {
    for (const layer of layers) {
      const iconId = layer.fileNames[key];
      if (iconId) return iconId;
    }
  }

  const dotSegments = (keys.at(-1) ?? "").split(".");
  for (let index = 1; index < dotSegments.length; index += 1) {
    const extension = dotSegments.slice(index).join(".");
    for (const layer of layers) {
      const iconId = layer.fileExtensions[extension];
      if (iconId) return iconId;
    }
  }

  if (options.languageId) {
    const languageId = normalizeKey(options.languageId);
    for (const layer of layers) {
      const iconId = layer.languageIds[languageId];
      if (iconId) return iconId;
    }
  }

  return defaultIcon(layers, "file");
}

/**
 * Root folders match only root-folder names. A closed-folder name also applies when expanded unless
 * an expanded name exists. Name specificity and folder state outrank the light override. Returns
 * null only when no default folder icon applies.
 */
export function resolveFolderIconId(
  mappings: IconThemeMappings,
  name: string,
  expanded: boolean,
  options: FilesystemIconResolutionOptions = {},
): string | null {
  const layers = layersFor(mappings, options.appearance);
  const namesFor = (layer: IconThemeLayer) => {
    const closed = options.root ? layer.rootFolderNames : layer.folderNames;
    const open = options.root ? layer.rootFolderNamesExpanded : layer.folderNamesExpanded;
    return expanded ? [open, closed] : [closed];
  };

  for (const key of nameKeys(name, options.relativePath)) {
    for (const state of expanded ? [0, 1] : [0]) {
      for (const layer of layers) {
        const iconId = namesFor(layer)[state]?.[key];
        if (iconId) return iconId;
      }
    }
  }

  const fallbacks: DefaultIconKey[] = options.root
    ? expanded
      ? ["rootFolderExpanded", "rootFolder", "folderExpanded", "folder"]
      : ["rootFolder", "folder"]
    : expanded
      ? ["folderExpanded", "folder"]
      : ["folder"];
  for (const key of fallbacks) {
    const iconId = defaultIcon(layers, key);
    if (iconId) return iconId;
  }
  return null;
}

/**
 * Returns the icon's SVG path relative to `iconDirectory` (manifest-relative, e.g. `../icons/`).
 * Null when the definition is missing or the path isn't a plain `.svg` path inside that directory.
 */
export function resolveIconAssetPath(
  manifest: unknown,
  iconId: string,
  iconDirectory: string,
): string | null {
  const definitions = asRecord(asRecord(manifest).iconDefinitions);
  if (!Object.hasOwn(definitions, iconId)) return null;
  const iconPath = asRecord(definitions[iconId]).iconPath;
  if (typeof iconPath !== "string") return null;

  const normalized = iconPath.replaceAll("\\", "/");
  const withoutDotPrefix = normalized.startsWith("./") ? normalized.slice(2) : normalized;
  if (!withoutDotPrefix.startsWith(iconDirectory)) return null;

  const relativePath = withoutDotPrefix.slice(iconDirectory.length);
  if (
    !relativePath.toLowerCase().endsWith(".svg") ||
    relativePath.startsWith("/") ||
    relativePath.includes(":") ||
    /[?#%]/.test(relativePath)
  ) {
    return null;
  }

  const segments = relativePath.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return null;

  return relativePath;
}

/** Every icon ID that any association, default or light override can resolve to. */
export function collectIconThemeIconIds(manifest: unknown): string[] {
  const mappings = getIconThemeMappings(manifest);
  const ids = new Set<string>();
  for (const layer of [mappings, mappings.light]) {
    for (const key of [
      "file",
      "folder",
      "folderExpanded",
      "rootFolder",
      "rootFolderExpanded",
    ] as const) {
      const iconId = layer[key];
      if (iconId) ids.add(iconId);
    }
    for (const map of [
      layer.fileNames,
      layer.fileExtensions,
      layer.languageIds,
      layer.folderNames,
      layer.folderNamesExpanded,
      layer.rootFolderNames,
      layer.rootFolderNamesExpanded,
    ]) {
      for (const iconId of Object.values(map)) ids.add(iconId);
    }
  }
  return [...ids];
}

/** Deduplicated asset paths for every reachable icon; throws on a missing or unsafe one. */
export function collectIconThemeAssetPaths(manifest: unknown, iconDirectory: string): string[] {
  return [
    ...new Set(
      collectIconThemeIconIds(manifest).map((iconId) => {
        const assetPath = resolveIconAssetPath(manifest, iconId, iconDirectory);
        if (!assetPath) {
          throw new Error(`Icon theme definition is missing or unsafe: ${iconId}`);
        }
        return assetPath;
      }),
    ),
  ];
}
