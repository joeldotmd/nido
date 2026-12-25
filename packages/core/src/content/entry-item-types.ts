import { join } from "node:path";
import { matchesItemTypes, type ItemType } from "./item-types.js";
import { readPageHead, type PageHeadFileSystem } from "./page-head-cache.js";
import type { DiscoveryEntry } from "./types.js";

/** Only Project filters need to read Page heads because the role distinguishes Projects. */
export async function entryMatchesItemTypes(
  rootPath: string,
  entry: DiscoveryEntry,
  types: readonly ItemType[],
  fs: PageHeadFileSystem,
): Promise<boolean> {
  if (types.length === 0) return true;
  if (!("kind" in entry)) return matchesItemTypes({ kind: entry.entryKind, role: null }, types);
  if (entry.kind !== "page") return matchesItemTypes({ kind: entry.kind, role: null }, types);
  const role = types.includes("project")
    ? (await readPageHead(join(rootPath, entry.pagePath), {}, fs)).role
    : null;
  return matchesItemTypes({ kind: "page", pageRepresentation: entry.representation, role }, types);
}
