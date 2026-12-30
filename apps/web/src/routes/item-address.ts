import { addressKind, compactId, titleSlug } from "@nido/core/addresses";
import type { ItemSummary, ItemMode } from "@nido/core/content-contract";
import { readingOf } from "@/api/readings";

/** The parts of an item's address, `/n/<nest>/<kind>/<title>-<id>`, for an item with an ID. */
export function itemParams(
  nest: string,
  item: Pick<ItemSummary, "kind" | "name"> & { id: string },
) {
  return {
    nest,
    kind: addressKind(item.kind),
    titleId: `${titleSlug(item.name)}-${compactId(item.id)}`,
  };
}

/**
 * An item's address when it has an ID. Otherwise the path form, which gives it one and then moves
 * to its address.
 */
export function itemLink(nest: string, item: Pick<ItemSummary, "kind" | "name" | "path" | "id">) {
  const { id } = item;
  if (id === null) return pathLink(nest, item.path, readingOf(item));
  return { to: "/n/$nest/$kind/$titleId", params: itemParams(nest, { ...item, id }) } as const;
}

/** The path form of an item, or the Nest top for ".". */
export function pathLink(nest: string, path: string, seen: string | null = null) {
  if (path === ".") return { to: "/n/$nest", params: { nest } } as const;
  // Keep the row’s reading in browser history so it stays out of copied links.
  return {
    to: "/n/$nest/open",
    params: { nest },
    search: { path },
    ...(seen === null ? {} : { state: { seen } }),
  } as const;
}

const ITEM_MODES: readonly ItemMode[] = ["page", "collection", "contents", "source", "preview"];

/** The `?mode=` of an item's address, when it names a mode. */
export function validateModeSearch(search: Record<string, unknown>): { mode?: ItemMode } {
  const mode = ITEM_MODES.find((candidate) => candidate === search.mode);
  return mode ? { mode } : {};
}
