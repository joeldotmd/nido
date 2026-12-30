import { basename, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readRecordText, type RecordFileSystem } from "../filesystem/regular-file.js";
import { loadRegisteredNests } from "../content/catalog-home.js";
import type { NestSummary } from "../content/content-contract.js";
import { NestMetadataSchema, type NestMetadata } from "../setup/execution/metadata.js";

export type NestDetailsFileSystem = RecordFileSystem;

/** The Nest's `nest.json`, or null when it's missing, invalid or not a regular file. */
export async function readNestMetadata(
  rootPath: string,
  fs: NestDetailsFileSystem = nodeFileSystem,
): Promise<NestMetadata | null> {
  try {
    const text = await readRecordText(fs, join(rootPath, ".nido", "nest.json"));
    if (text === null) return null;
    return NestMetadataSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

/** The name a Nest shows: its `nest.json`'s display name, or its slug when that's missing or blank. */
function shownName(metadata: { displayName: string } | null, slug: string): string {
  const name = metadata?.displayName.trim();
  return name ? name : slug;
}

/**
 * The name a Nest shows, as `listNestSummaries` gives it. Without the registry's slug, as in the
 * CLI, the Nest's folder name stands in for it, which is the slug unless the folder was renamed;
 * it only matters when `nest.json` has no usable name.
 */
export async function nestDisplayName(
  nest: { rootPath: string; slug?: string },
  fs: NestDetailsFileSystem = nodeFileSystem,
): Promise<string> {
  return shownName(await readNestMetadata(nest.rootPath, fs), nest.slug ?? basename(nest.rootPath));
}

/**
 * Reads the ID and name together. A blank display name falls back to the folder name.
 * Returns null if `nest.json` is unreadable or invalid.
 */
export async function readNestIdAndName(
  rootPath: string,
  fs: NestDetailsFileSystem = nodeFileSystem,
): Promise<{ id: string; name: string } | null> {
  const metadata = await readNestMetadata(rootPath, fs);
  return metadata && { id: metadata.id, name: shownName(metadata, basename(rootPath)) };
}

/**
 * Return the registered folder only if its `nest.json` confirms the requested Nest ID. Return null
 * if the Home has no matching entry, the folder is missing, or the ID differs.
 */
export async function findNestRootById(
  homePath: string,
  id: string,
  fs: NestDetailsFileSystem = nodeFileSystem,
): Promise<string | null> {
  const nests = await loadRegisteredNests(homePath, fs).catch(() => []);
  const nest = nests.find((entry) => entry.id === id);
  if (!nest) return null;
  return (await readNestIdAndName(nest.rootPath, fs))?.id === id ? nest.rootPath : null;
}

/**
 * Every Nest registered in the Home, with its name, folder on disk, icon and purpose. A Nest whose `nest.json`
 * can't be read is listed by its slug, as `invalid`. Never writes.
 */
export async function listNestSummaries(
  homePath: string,
  fs: NestDetailsFileSystem = nodeFileSystem,
): Promise<NestSummary[]> {
  const summaries: NestSummary[] = [];
  for (const nest of await loadRegisteredNests(homePath, fs)) {
    const metadata = await readNestMetadata(nest.rootPath, fs);
    summaries.push({
      id: nest.id,
      slug: nest.slug,
      displayName: shownName(metadata, nest.slug),
      rootPath: nest.rootPath,
      icon: metadata?.icon ?? null,
      purpose: metadata?.purpose ?? null,
      status: metadata ? "ok" : "invalid",
    });
  }
  return summaries;
}
