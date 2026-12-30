/** Extract consecutive blocks as top-level Markdown. */

import type { BlockRun, PageBlock } from "../content-contract.js";
import { textWithoutContainers } from "../container-text.js";
import { withLineFeeds } from "../page-edit/block-writer.js";
import { blockEnd } from "../page-edit/edit-region.js";
import { markerStart } from "../page-edit/list-items.js";
import { childrenOf, isWithin, type StartDocument } from "../page-edit/start-document.js";
import { definitionsUsed, type Definition } from "./definitions.js";
import { parentOf } from "./leave-page.js";
import type { SelectedRun } from "./selected-run.js";

export type TakenRun = {
  /** The blocks alone, without the indent and quote marks around them. List items come as a list. */
  text: string;
  /** The definitions they use, which can be anywhere in the page. */
  definitions: Definition[];
};

/** The blocks of `run`, or null when the page has no such run. */
export function blocksOf(document: StartDocument, { parent, from, to }: BlockRun) {
  const blocks = childrenOf(document, parent);
  if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
  return from >= 0 && from < to && to <= blocks.length ? blocks.slice(from, to) : null;
}

/** Strip the surrounding list indentation and quote markers from this range. */
export function textBetween({ text }: StartDocument, start: number, end: number): string {
  return withLineFeeds(textWithoutContainers(text, { start, end }));
}

/**
 * The first item's ID comment falls outside the extracted range. Restore it above the list marker.
 */
function itemsText(items: PageBlock[], document: StartDocument): string {
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const list = textBetween(document, markerStart(document.text, first), last.range.end);
  return first.id === null ? list : `<!-- nido:block-id=${first.id} -->\n${list}`;
}

/** Return the Markdown for consecutive blocks, or an empty string for an empty selection. */
export function textOf(blocks: PageBlock[], document: StartDocument): string {
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  if (first === undefined || last === undefined) return "";
  if (first.data.type === "list-item") return itemsText(blocks, document);
  // A definition left out from between two of them ends a stretch.
  const siblings = childrenOf(document, parentOf(first.key));
  const from = siblings.indexOf(first);
  const gap = blocks.findIndex((block, index) => siblings[from + index] !== block);
  if (gap > 0) {
    return `${textOf(blocks.slice(0, gap), document)}\n\n${textOf(blocks.slice(gap), document)}`;
  }
  return textBetween(document, first.range.start, blockEnd(document.text, last));
}

/**
 * Definitions referenced by the blocks, or by the `loose` ones that go with them, but stored outside
 * the blocks.
 */
export function definitionsFor(
  blocks: PageBlock[],
  document: StartDocument,
  loose: Definition[] = [],
): Definition[] {
  const labels = new Set(loose.map(({ label }) => label));
  const used = definitionsUsed([...blocks, ...loose.map(({ block }) => block)], document);
  return [...loose, ...used.filter(({ label }) => !labels.has(label))].filter(
    ({ block }) => !blocks.some(({ key }) => isWithin(block.key, key)),
  );
}

/** The selected blocks and every definition that goes with them. */
export function takeRun(document: StartDocument, { blocks, loose }: SelectedRun): TakenRun {
  return { text: textOf(blocks, document), definitions: definitionsFor(blocks, document, loose) };
}
