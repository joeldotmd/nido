import type { ItemListing, ItemMode, ItemSummary, PreviewKind } from "@nido/core/content-contract";
import { addressModes } from "@nido/core/item-modes";
import type { QueryKey } from "@tanstack/react-query";
import { isRecord } from "@nido/ui";
import { baseName } from "@/lib/nest-path";
import { contentKind, itemTitle } from "./item-labels";
import type { WorkspaceTab } from "./workspace-context";
import type { NidoContentKind } from "./workspace-types";

/**
 * What an item page's address gives: an ID, kind letter and title (`/<kind>/<title>-<id>`), or a
 * path, with "." for the Nest's top folder.
 */
export type ItemAddress = { id?: string; kind?: string; title?: string; path?: string };

/** What's known about an item before it arrives, best source first. */
export type KnownItem = {
  /** Its name, when memory, its path or its tab has it. */
  name: string | null;
  /** What its tab and last crumb show: a Nido Page's title, else its name (`itemTitle`). */
  title: string | null;
  /** How long its name is, or its address's title when the name isn't known. */
  nameLength: number;
  path: string | null;
  /** Its kind for icons, with `name`; null unless memory or its tab has it. */
  kind: NidoContentKind | null;
  /**
   * From memory, else Core's guess from its address's kind and its best known name; null when
   * neither tells.
   */
  modes: { modes: ItemMode[]; preview: PreviewKind | null } | null;
  /** Its size in bytes, when memory has it; null for folders. */
  size: number | null;
  /** A folder's items, when memory has its listing. */
  children: ItemSummary[] | null;
  /** Seeds its placeholders' widths, the same on every load: its ID, else its path. */
  seed: string;
};

/** A name's length when nothing tells it: about a short word or two. */
const UNKNOWN_NAME_LENGTH = 12;

/**
 * Best source first: `cached`, its summary in memory, then `tab`, then the address. `listingAt`
 * gives a folder's listing in memory.
 */
export function knownItem({
  address,
  cached,
  tab,
  listingAt = () => null,
}: {
  address: ItemAddress;
  cached: ItemSummary | null;
  tab: Pick<WorkspaceTab, "label" | "kind" | "path"> | null;
  listingAt?: (path: string) => ItemListing | null;
}): KnownItem {
  const path = cached?.path ?? tab?.path ?? address.path ?? null;
  // A tab shows a Nido Page's title, so its label is the name only when there's no path.
  const name =
    cached?.name ?? (path !== null && path !== "." ? baseName(path) : null) ?? tab?.label ?? null;
  return {
    name,
    title: cached ? itemTitle(cached) : (tab?.label ?? name),
    nameLength: name?.length ?? address.title?.length ?? UNKNOWN_NAME_LENGTH,
    path,
    kind: cached ? contentKind(cached) : (tab?.kind ?? null),
    modes: cached
      ? { modes: cached.modes, preview: cached.preview }
      : addressModes(address.kind, name ?? address.title),
    size: cached?.size ?? null,
    children: path === null ? null : (listingAt(path)?.items ?? null),
    seed: address.id ?? path ?? "",
  };
}

function summariesIn(key: QueryKey, data: unknown): readonly unknown[] {
  if (!isRecord(data)) return [];
  switch (key[2]) {
    case "folder":
      return [data.parent, ...(Array.isArray(data.items) ? data.items : [])];
    case "item":
      return [data];
    case "search":
      return Array.isArray(data.items) ? data.items : [];
    case "pages":
      return Array.isArray(data.groups)
        ? data.groups.flatMap((group) =>
            isRecord(group) && Array.isArray(group.pages) ? group.pages : [],
          )
        : [];
    case "projects":
      return [
        ...(Array.isArray(data.items) ? data.items : []),
        ...(Array.isArray(data.hidden) ? data.hidden : []),
      ];
    default:
      return [];
  }
}

const isSummary = (value: unknown): value is ItemSummary =>
  isRecord(value) &&
  typeof value.name === "string" &&
  typeof value.path === "string" &&
  Array.isArray(value.modes);

/** Match cached items by ID. Only fall back to path when the address lacks an ID. */
export function cachedSummary(
  entries: readonly (readonly [QueryKey, unknown])[],
  address: ItemAddress,
): ItemSummary | null {
  const { id, path } = address;
  const matches = (summary: ItemSummary) =>
    id !== undefined ? summary.id === id : path !== undefined && summary.path === path;
  for (const [key, data] of entries) {
    for (const summary of summariesIn(key, data)) {
      if (isSummary(summary) && matches(summary)) return summary;
    }
  }
  return null;
}
