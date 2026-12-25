/**
 * Readings leave out positions, heading anchors and where links go, so what an edit expected can
 * be compared with what the written text reads as.
 */

import type {
  BlockData,
  EditBlockData,
  EditInline,
  PageBlock,
  PageInline,
  RetakeStretch,
} from "../content-contract.js";
import { pastContainers } from "../container-text.js";
import { frontAt, withoutPlace } from "./block-place.js";
import { withLineFeeds } from "./block-writer.js";
import { escapePipes } from "../tables/table-edit.js";

/** A block's reading and its children's, in order. */
export type BlockReading = { own: string; children: BlockReading[] };

export type { RetakeStretch };

type Inline =
  | { type: "text"; value: string }
  | { type: "emphasis" | "strong" | "strike" | "underline"; children: Inline[] }
  | { type: "code"; value: string }
  | { type: "link"; href: string; title: string | null; children: Inline[] }
  | { type: "break" }
  | { type: "piece"; source: string };

function fromPage(items: PageInline[], source: string): Inline[] {
  return items.map((item): Inline => {
    switch (item.type) {
      case "text":
      case "code":
        return { type: item.type, value: item.value };
      case "emphasis":
      case "strong":
      case "strike":
      case "underline":
        return { type: item.type, children: fromPage(item.children, source) };
      case "link":
        return {
          type: "link",
          href: item.href,
          title: item.rawTitle,
          children: fromPage(item.children, source),
        };
      case "break":
        return { type: "break" };
      case "wiki-link":
      case "image":
      case "html":
        return { type: "piece", source: source.slice(item.range.start, item.range.end) };
    }
  });
}

function fromEdit(items: EditInline[]): Inline[] {
  return items.map((item): Inline => {
    switch (item.type) {
      case "text":
      case "code":
        return { type: item.type, value: item.value };
      case "emphasis":
      case "strong":
      case "strike":
      case "underline":
        return { type: item.type, children: fromEdit(item.children) };
      case "link":
        return {
          type: "link",
          href: item.href,
          title: item.title,
          children: fromEdit(item.children),
        };
      case "break":
        return { type: "break" };
      case "wiki-link":
      case "image":
      case "html":
        return { type: "piece", source: item.source };
    }
  });
}

/** Escaped and bare wiki link separators mean the same thing inside cells. */
function cellPieces(items: Inline[]): Inline[] {
  return items.map((item): Inline => {
    if (item.type === "piece") return { ...item, source: escapePipes(item.source) };
    if ("children" in item) return { ...item, children: cellPieces(item.children) };
    return item;
  });
}

/**
 * Normalize equivalent formatting to the writer's order, with underline outermost and italic
 * outside bold.
 */
function inOrder(item: Inline): Inline {
  if (item.type === "strong" || item.type === "emphasis" || item.type === "strike") {
    const [only, ...rest] = item.children;
    if (only?.type === "underline" && rest.length === 0) {
      return { type: "underline", children: [inOrder({ ...item, children: only.children })] };
    }
  }
  if (item.type !== "strong") return item;
  const [only, ...rest] = item.children;
  return only?.type === "emphasis" && rest.length === 0
    ? { type: "emphasis", children: [{ type: "strong", children: only.children }] }
    : item;
}

/** Neighboring text merged, empty text dropped, marks in one order (`inOrder`). */
function merged(items: Inline[]): Inline[] {
  const result: Inline[] = [];
  for (const item of items) {
    const value = inOrder(
      item.type === "emphasis" ||
        item.type === "strong" ||
        item.type === "strike" ||
        item.type === "underline" ||
        item.type === "link"
        ? { ...item, children: merged(item.children) }
        : item,
    );
    const last = result[result.length - 1];
    if (value.type === "text" && value.value === "") continue;
    // A mark around nothing is dropped, as the writer drops it.
    if (value.type !== "link" && "children" in value && value.children.length === 0) continue;
    if (value.type === "text" && last?.type === "text") {
      result[result.length - 1] = { type: "text", value: last.value + value.value };
    } else {
      result.push(value);
    }
  }
  return result;
}

/** Without the spaces at the end of each line, which Core drops when it writes. */
function trimmed(items: Inline[]): Inline[] {
  const result: Inline[] = [];
  let line: Inline[] = [];
  for (const item of items) {
    if (item.type !== "break") {
      line.push(item);
      continue;
    }
    result.push(...lineTrimmed(line), item);
    line = [];
  }
  result.push(...lineTrimmed(line));
  return merged(result);
}

/** Match the writer by trimming across inline boundaries when a trailing item becomes empty. */
function lineTrimmed(line: Inline[]): Inline[] {
  const items = merged(line);
  for (let last = items.pop(); last !== undefined; last = items.pop()) {
    const kept = merged([trimmedEnd(last)]);
    if (kept.length > 0) return [...items, ...kept];
  }
  return [];
}

function trimmedEnd(item: Inline): Inline {
  switch (item.type) {
    case "text":
      return { type: "text", value: item.value.replace(/[ \t]+$/u, "") };
    case "emphasis":
    case "strong":
    case "strike":
    case "underline":
    case "link":
      return { ...item, children: trimmed(item.children) };
    default:
      return item;
  }
}

function inlineReading(items: Inline[]): Inline[] {
  return trimmed(merged(items));
}

function reading(value: unknown): string {
  return JSON.stringify(value);
}

/** The reading of a block as read from `source`, without its children. */
export function ownReading(block: PageBlock, source: string): string {
  const data = block.data;
  const inline = (items: PageInline[]) => inlineReading(fromPage(items, source));
  return reading({
    id: block.id,
    ...dataReading(data, inline, () => frontAt(source, opaqueStart(block, source))),
  });
}

/** Where an opaque block's source starts: after its ID comment line and the containers' marks. */
function opaqueStart(block: PageBlock, source: string): number {
  return block.id === null
    ? block.range.start
    : pastContainers(source, source.indexOf("\n", block.range.start) + 1);
}

function dataReading(
  data: BlockData,
  inline: (items: PageInline[]) => Inline[],
  front: () => string,
): Record<string, unknown> {
  switch (data.type) {
    case "heading":
      return { type: data.type, depth: data.depth, inline: inline(data.inline) };
    case "paragraph":
      return { type: data.type, inline: inline(data.inline) };
    case "list":
      return { type: data.type, ordered: data.ordered, start: data.start };
    case "list-item":
      return { type: data.type, checked: data.checked, inline: inline(data.inline) };
    case "quote":
    case "thematic-break":
      return { type: data.type };
    case "callout":
      return { type: data.type, kind: data.kind, title: inline(data.title) };
    case "code":
      return { type: data.type, lang: data.lang || null, text: data.text };
    case "table":
      return {
        type: data.type,
        align: data.align,
        rows: data.rows.map((row) => row.map((cell) => cellPieces(inline(cell)))),
      };
    case "colon-fence":
      return { type: data.type, name: data.name, argument: data.argument };
    case "opaque":
      return {
        type: data.type,
        reason: data.reason,
        // Inside a quote its range can take the blank quote lines after it, which say nothing.
        source: withoutPlace(withLineFeeds(data.source), front()).replace(/\s+$/u, ""),
      };
  }
}

/**
 * The reading leaves out children. A table's kept cells and alignment are read from `start`, the
 * block it continues.
 */
export function editReading(
  data: EditBlockData,
  id: string | null,
  start: { data: BlockData; source: string } | null = null,
  exactCell: ExactCell | null = null,
): string {
  const inline = (items: EditInline[]) => inlineReading(fromEdit(items));
  switch (data.type) {
    case "heading":
      return reading({ id, type: data.type, depth: data.depth, inline: inline(data.inline) });
    case "paragraph":
      return reading({ id, type: data.type, inline: inline(data.inline) });
    case "list":
      return reading({ id, type: data.type, ordered: data.ordered, start: data.start });
    case "list-item":
      return reading({ id, type: data.type, checked: data.checked, inline: inline(data.inline) });
    case "quote":
    case "thematic-break":
      return reading({ id, type: data.type });
    case "code":
      return reading({ id, type: data.type, lang: data.lang || null, text: data.text });
    case "table": {
      const was = start?.data.type === "table" ? start.data : null;
      const source = start?.source ?? "";
      const align = data.align.map((value) =>
        value.kind === "new" ? value.align : (was?.align[value.column] ?? null),
      );
      const rows = data.rows.map((row) =>
        row.map((cell) => {
          if (cell.kind === "keep") {
            return cellPieces(
              inlineReading(fromPage(was?.rows[cell.row]?.[cell.column] ?? [], source)),
            );
          }
          // A cell sent as one piece of exact text reads as that text does in a cell.
          const [only, ...more] = cell.inline;
          const read = only?.type === "html" && more.length === 0 ? exactCell?.(only.source) : null;
          return cellPieces(
            read ? inlineReading(fromPage(read.inline, read.source)) : inline(cell.inline),
          );
        }),
      );
      // A short row reads filled out to every column, as the Page reads the table it makes.
      const empty = cellPieces(inline([]));
      const filled = rows.map((row) => [
        ...row,
        ...Array.from({ length: Math.max(align.length - row.length, 0) }, () => empty),
      ]);
      return reading({ id, type: data.type, align, rows: filled });
    }
    case "colon-fence":
      return reading({ id, type: data.type, name: data.name, argument: data.argument });
    case "source":
      // Keep the continued block's reason, or guess it from the text. If the saved text reads as
      // another block, this won't match and the editor takes Core's reading.
      return reading({
        id,
        type: "opaque",
        reason:
          start?.data.type === "opaque"
            ? start.data.reason
            : data.text.startsWith(":")
              ? "unsupported-syntax"
              : "html",
        source: withLineFeeds(data.text).replace(/\s+$/u, ""),
      });
    case "callout":
      // A kind reads in lower case, however it's written.
      return reading({
        id,
        type: data.type,
        kind: data.kind.toLowerCase(),
        title: inline(data.title),
      });
  }
}

/** How a table cell's exact text reads: its inline content, and the text its ranges point into. */
export type ExactCell = (text: string) => { inline: PageInline[]; source: string } | null;

/** The readings of read blocks, children included. */
export function blockReadings(blocks: PageBlock[], source: string): BlockReading[] {
  return blocks.map((block) => ({
    own: ownReading(block, source),
    children: blockReadings(block.children, source),
  }));
}

function same(left: BlockReading, right: BlockReading): boolean {
  return (
    left.own === right.own &&
    left.children.length === right.children.length &&
    left.children.every((child, index) => same(child, right.children[index]!))
  );
}

/**
 * Skip the blocks that match at each end. A single pair left whose own reading matches is compared
 * inside; anything else is a stretch for the editor to take from Core.
 */
export function retakeStretches(
  expected: BlockReading[],
  actual: PageBlock[],
  source: string,
): RetakeStretch[] {
  const stretches: RetakeStretch[] = [];
  compareLevel(null, expected, actual, blockReadings(actual, source), stretches);
  return stretches;
}

function compareLevel(
  parent: string | null,
  expected: BlockReading[],
  actual: PageBlock[],
  readings: BlockReading[],
  stretches: RetakeStretch[],
): void {
  const shorter = Math.min(expected.length, readings.length);
  let head = 0;
  while (head < shorter && same(expected[head]!, readings[head]!)) head++;
  let tail = 0;
  while (
    tail < shorter - head &&
    same(expected[expected.length - 1 - tail]!, readings[readings.length - 1 - tail]!)
  ) {
    tail++;
  }
  const sent = expected.length - tail - head;
  const to = readings.length - tail;
  if (sent === 0 && to === head) return;
  const left = expected[head];
  const right = readings[head];
  const block = actual[head];
  if (sent === 1 && to === head + 1 && left && right && block && left.own === right.own) {
    compareLevel(block.key, left.children, block.children, right.children, stretches);
    return;
  }
  stretches.push({ parent, from: head, to, sent });
}
