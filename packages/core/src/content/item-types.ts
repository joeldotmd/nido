// The types `--type` picks. Imports only types, so the Web can share it.

import type { ItemSummary } from "./content-contract.js";

/** What `--type` picks, in the order help lists them. */
export const ITEM_TYPES = ["page", "project", "folder", "file", "markdown", "reference"] as const;

export type ItemType = (typeof ITEM_TYPES)[number];

/** The type a word names; `directory` is the other word for a folder. */
export function itemTypeNamed(word: string): ItemType | undefined {
  if (word === "directory") return "folder";
  return ITEM_TYPES.find((type) => type === word);
}

export type TypedItem = Pick<ItemSummary, "kind" | "pageRepresentation" | "role">;

/** Empty filters match everything. Standalone Markdown and Projects also match `page`. */
export function matchesItemTypes(item: TypedItem, types: readonly ItemType[]): boolean {
  return types.length === 0 || types.some((type) => isItemType(item, type));
}

function isItemType(item: TypedItem, type: ItemType): boolean {
  switch (type) {
    case "page":
      return item.kind === "page";
    case "project":
      return item.kind === "page" && item.role === "project";
    case "folder":
      return item.kind === "container";
    case "file":
      return item.kind === "file";
    case "markdown":
      return item.pageRepresentation === "standalone-markdown";
    case "reference":
      return item.kind === "reference" || item.kind === "invalid-reference";
  }
}
