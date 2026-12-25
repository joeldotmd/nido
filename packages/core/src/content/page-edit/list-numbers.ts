/**
 * Renumber entire affected lists from their first number, even if every marker was `1.`. Adjust
 * continuation indentation when marker widths change.
 */

import type { PageBlock } from "../content-contract.js";
import { continuationOf, frontAt } from "./block-place.js";
import type { TextRegion } from "./edit-region.js";
import {
  contentIndent,
  ItemNumberTooLarge,
  markerOf,
  markerStart,
  MAX_ITEM_NUMBER,
  shiftedLine,
} from "./list-items.js";

/**
 * The first marker in the inclusive range selects the list. Use `base` only if that marker starts
 * the list.
 */
export type NumberPoint = { from: number; to: number; base: number | null; group: number };

type Item = { block: PageBlock; marker: number };

/** The items of every numbered list, each list in order. */
function numberedLists(blocks: PageBlock[], text: string, lists: Item[][] = []): Item[][] {
  for (const block of blocks) {
    if (block.data.type === "list" && block.data.ordered) {
      lists.push(block.children.map((item) => ({ block: item, marker: markerStart(text, item) })));
    }
    numberedLists(block.children, text, lists);
  }
  return lists;
}

function lineAt(text: string, offset: number): string {
  const end = text.indexOf("\n", offset);
  return text.slice(offset, end < 0 ? undefined : end).replace(/\r$/u, "");
}

/** The regions that number the points' lists. */
export function numberingRegions(
  text: string,
  blocks: PageBlock[],
  points: NumberPoint[],
): TextRegion[] {
  const lists = numberedLists(blocks, text);
  const bases = new Map<Item[], number | null>();
  const groupsOf = new Map<Item[], Set<number>>();
  for (const point of points) {
    let found: { list: Item[]; at: number } | null = null;
    // A plain loop, so the assignments narrow `found`; a callback's wouldn't.
    for (const list of lists) {
      for (let at = 0; at < list.length; at++) {
        const item = list[at]!;
        if (item.marker < point.from || item.marker > point.to) continue;
        if (found === null || item.marker < found.list[found.at]!.marker) found = { list, at };
      }
    }
    if (found === null) continue;
    const { list, at } = found;
    const base = at === 0 ? point.base : null;
    if (!bases.has(list) || base !== null) bases.set(list, base ?? bases.get(list) ?? null);
    groupsOf.set(list, (groupsOf.get(list) ?? new Set()).add(point.group));
  }
  const firstOf = (list: Item[], base: number | null) =>
    base ?? markerOf(lineAt(text, list[0]!.marker))!.number!;
  // Every list is checked first, so one refusal names the edits of every list that would overflow.
  const overflowing = [...bases]
    .filter(([list, base]) => firstOf(list, base) + list.length - 1 > MAX_ITEM_NUMBER)
    .flatMap(([list]) => [...groupsOf.get(list)!]);
  if (overflowing.length > 0) throw new ItemNumberTooLarge([...new Set(overflowing)]);
  const regions: TextRegion[] = [];
  for (const [list, base] of bases) {
    let next = firstOf(list, base);
    for (let index = 0; index < list.length; index++, next++) {
      renumber(text, list, index, next, regions);
    }
  }
  return regions;
}

/** Gives item `index` the number `number`, shifting its later lines if the width changes. */
function renumber(
  text: string,
  list: Item[],
  index: number,
  number: number,
  regions: TextRegion[],
) {
  const { block, marker } = list[index]!;
  const line = lineAt(text, marker);
  const old = markerOf(line)!;
  if (old.number === number) return;
  const digits = old.text.length - 1;
  const written = String(number);
  regions.push({ start: marker, end: marker + digits, text: written });
  const by = written.length - digits;
  if (by === 0) return;
  const prefix = continuationOf(frontAt(text, marker));
  const indent = contentIndent(line);
  const shift = (lineStart: number) => {
    const line = lineAt(text, lineStart);
    if (shiftedLine(line, prefix, indent, by) === line) return;
    const at = lineStart + prefix.length;
    regions.push(
      by > 0 ? { start: at, end: at, text: " ".repeat(by) } : { start: at, end: at - by, text: "" },
    );
  };
  // The item's later lines, then the ID comment of the item after it, which sits inside this one.
  for (let at = text.indexOf("\n", marker) + 1; at > 0 && at < block.range.end;) {
    shift(at);
    at = text.indexOf("\n", at) + 1;
  }
  const after = list[index + 1]?.block;
  if (after !== undefined && after.id !== null)
    shift(after.range.start - frontAt(text, after.range.start).length);
}
