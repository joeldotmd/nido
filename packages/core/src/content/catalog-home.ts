import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { HomeMetadataSchema } from "../setup/execution/metadata.js";
import { refreshNestCatalog, type RefreshNestCatalogOptions } from "./catalog.js";
import type { CatalogRefreshResult, CatalogSource } from "./catalog-types.js";

export type RegisteredNest = {
  id: string;
  slug: string;
  path: string;
  rootPath: string;
};

export type CatalogHomeFileSystem = Pick<FileSystem, "stat" | "readText">;

export async function loadRegisteredNests(
  homePath: string,
  fs: CatalogHomeFileSystem = nodeFileSystem,
): Promise<RegisteredNest[]> {
  const markerPath = join(homePath, ".nido", "home.json");
  const stat = await fs.stat(markerPath);
  if (!stat || stat.kind !== "file") {
    throw new Error(`Nido Home metadata is missing: "${markerPath}"`);
  }
  const metadata = HomeMetadataSchema.parse(JSON.parse(await fs.readText(markerPath)));
  return metadata.nests.map((nest) => ({ ...nest, rootPath: join(homePath, nest.path) }));
}

/** The registered Nest named `name` (its slug, in any case), or null. */
export async function findRegisteredNest(
  homePath: string,
  name: string,
  fs: CatalogHomeFileSystem = nodeFileSystem,
): Promise<RegisteredNest | null> {
  const slug = name.toLowerCase();
  return (await loadRegisteredNests(homePath, fs)).find((nest) => nest.slug === slug) ?? null;
}

/** Compares real paths so symlinked Homes still match. Returns null for an unregistered folder. */
export async function findRegisteredNestAt(
  homePath: string,
  rootPath: string,
  fs: CatalogHomeFileSystem = nodeFileSystem,
): Promise<RegisteredNest | null> {
  const target = await realpath(rootPath).catch(() => null);
  if (!target) return null;
  for (const nest of await loadRegisteredNests(homePath, fs)) {
    if ((await realpath(nest.rootPath).catch(() => null)) === target) return nest;
  }
  return null;
}

export async function refreshRegisteredNestCatalogs(
  homePath: string,
  source: CatalogSource,
  options: Omit<RefreshNestCatalogOptions, "source"> = {},
): Promise<Array<{ nest: RegisteredNest; result: CatalogRefreshResult }>> {
  const nests = await loadRegisteredNests(homePath, options.fs ?? nodeFileSystem);
  const results: Array<{ nest: RegisteredNest; result: CatalogRefreshResult }> = [];
  for (const nest of nests) {
    results.push({ nest, result: await refreshNestCatalog(nest.rootPath, { ...options, source }) });
  }
  return results;
}
