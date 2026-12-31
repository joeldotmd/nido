import type { ItemSummary } from "@nido/core/content-contract";
import { contentKind } from "./item-labels";
import { roundLength, seededLengths } from "./placeholder-shapes";
import type { NidoContentKind } from "./workspace-types";

/**
 * An item of a folder still loading: its name's length, and its name and kind, for its icon, when
 * known.
 */
export type ContentsPlaceholder = {
  name: string | null;
  kind: NidoContentKind | null;
  layout?: ItemSummary["collectionLayout"];
  nameLength: number;
};

/**
 * One per item of `children`, the folder's listing in memory, with its icon and its name's length
 * rounded; else `count` of them, with lengths seeded by `seed`.
 */
export function contentsPlaceholders(
  children: readonly ItemSummary[] | null,
  seed: string,
  count: number,
): ContentsPlaceholder[] {
  if (children) {
    return children.map((child) => ({
      name: child.name,
      kind: contentKind(child),
      layout: child.collectionLayout,
      nameLength: roundLength(child.name.length),
    }));
  }
  return seededLengths(seed, count, 6, 22).map((nameLength) => ({
    name: null,
    kind: null,
    nameLength,
  }));
}
