/**
 * Where a group of edits writes and what: its blocks written, fitted to their place, with the
 * blank lines that go with them. Inside a list the items take the list's marker. Two lists that
 * end up touching are one list: when neither has blank lines between its items, the blank line
 * between them goes too.
 */

import { textWithoutContainers } from "../container-text.js";
import type { BlockData, EditBlock, EditBlockData, PageBlock } from "../content-contract.js";
import { continuationOf, fitToPlace, frontAt, isContainerText } from "./block-place.js";
import {
  followsText,
  isOrdered,
  newListShape,
  writeBlock,
  writeItems,
  type BlockWriterContext,
  type ListShape,
} from "./block-writer.js";
import {
  bodyGap,
  calloutOpening,
  closingLineStart,
  keepsOptionsRunIn,
  namedBlockOpening,
  joinsFirstLine,
} from "./callout-text.js";
import { readsAsOptions } from "../page-blocks.js";
import { contentIndent, markerOf, markerStart } from "./list-items.js";
import { childrenOf, type StartDocument } from "./start-document.js";

/** Edits that touch under the same parent, written as one. */
export type EditGroup = {
  members: number[];
  parent: string | null;
  from: number;
  to: number;
  blocks: EditBlock[];
};

/** A place in the text replaced by new text. */
export type TextRegion = { start: number; end: number; text: string };

/**
 * Where numbering starts again once the region is written: at the item whose marker is at `old`
 * in the start text, or with `old` null, at the first item in the region's new text.
 */
export type RegionPoint = { old: number | null; base: number | null };

export type GroupRegion = TextRegion & { points: RegionPoint[] };

function lineStart(text: string, offset: number): number {
  return text.lastIndexOf("\n", offset - 1) + 1;
}

/** The line before the one `offset` is on, without its line break. */
function lineBefore(text: string, offset: number): string {
  const start = lineStart(text, offset);
  return start === 0 ? "" : text.slice(lineStart(text, start - 1), start - 1).replace(/\r$/u, "");
}

function firstLine(text: string): string {
  return text.split("\n", 1)[0]!;
}

/** Whether no blank line stands between the blocks. */
export function isTight(text: string, blocks: PageBlock[]): boolean {
  return blocks.every(
    (block, index) =>
      index === 0 ||
      !/\n[ \t>]*\r?\n/u.test(text.slice(blockEnd(text, blocks[index - 1]!), block.range.start)),
  );
}

export function startListShape(block: PageBlock, text: string): ListShape | null {
  return block.data.type === "list"
    ? { marker: block.data.marker, tight: isTight(text, block.children) }
    : null;
}

/** The end of the last line before `offset` that holds more than indent and quote marks. */
function afterLastContentLine(text: string, offset: number): number {
  let end = offset;
  while (end > 0) {
    const start = lineStart(text, end - 1);
    if (!isContainerText(text.slice(start, end - 1).replace(/\r$/u, "")))
      return end - 1 - (text[end - 2] === "\r" ? 1 : 0);
    end = start;
  }
  return offset;
}

/** Where an item's text starts on its first line: its ID comment's indent belongs to the item before. */
function itemStart(text: string, item: PageBlock): number {
  if (item.id === null) return item.range.start;
  return lineStart(text, item.range.start) + frontAt(text, markerStart(text, item)).length;
}

/** The indent of an item's blocks, as its later lines carry it. */
function itemChildPrefix(text: string, item: PageBlock): string {
  const marker = markerStart(text, item);
  const lineEnd = text.indexOf("\n", marker);
  const line = text.slice(marker, lineEnd < 0 ? undefined : lineEnd).replace(/\r$/u, "");
  return continuationOf(frontAt(text, marker)) + " ".repeat(contentIndent(line));
}

/** How two lists that end up touching join, or null when they stay two. */
function joined(left: ListShape | null, right: ListShape | null) {
  if (left === null || right === null || left.marker !== right.marker) return null;
  return { ordered: isOrdered(left.marker), tight: left.tight && right.tight };
}

export function groupRegion(
  group: EditGroup,
  groups: EditGroup[],
  document: StartDocument,
  writer: BlockWriterContext,
): GroupRegion {
  const parent = group.parent === null ? null : document.byKey.get(group.parent)!;
  const region =
    parent?.data.type === "list"
      ? listRegion(group, groups, parent, document, writer)
      : blockRegion(group, parent, document, writer);
  return { ...region, points: [...region.points, ...enclosingListPoints(group, document)] };
}

/**
 * An edit inside an item is an edit to its list, and to the lists around that: each numbered
 * list the edited place is inside is numbered again, from its first item.
 */
function enclosingListPoints(group: EditGroup, document: StartDocument): RegionPoint[] {
  if (group.parent === null) return [];
  const parts = group.parent.split(".");
  const points: RegionPoint[] = [];
  // The parent list itself is numbered by its own region; the lists around it are not.
  for (let length = parts.length - 1; length > 0; length--) {
    const block = document.byKey.get(parts.slice(0, length).join("."))!;
    if (block.data.type === "list" && block.data.ordered) {
      points.push({ old: markerStart(document.text, block.children[0]!), base: null });
    }
  }
  return points;
}

/**
 * Blocks put in a callout or a named block that has none, written as one with a body is: in a
 * quote, on the lines after its first, each with its `>`; in a fence, right before its closing
 * line.
 */
function emptyBodyRegion(block: PageBlock, written: string, text: string): TextRegion {
  const fence = namedBlockOpening(text, block) ?? calloutOpening(text, block)!.fence;
  if (fence === null) {
    const opening = calloutOpening(text, block)!;
    const end = block.range.end;
    if (written === "") return { start: end, end, text: "" };
    const prefix = continuationOf(
      text.slice(lineStart(text, opening.markStart), opening.markStart),
    );
    // In place of the empty `>` lines a body emptied by a save left; a blank line first when the
    // body would join the first line (`joinsFirstLine`).
    const gap = joinsFirstLine(written) ? `\n${prefix.trimEnd()}` : "";
    return {
      start: opening.lineEnd,
      end,
      text: `${gap}\n${prefix}${fitToPlace(written, prefix)}`,
    };
  }
  const closing = closingLineStart(text, block);
  if (written === "") return { start: closing, end: closing, text: "" };
  // The closing line's indent and quote marks, which each body line carries too.
  const prefix = /^[ \t>]*/u.exec(text.slice(closing))![0];
  // In place of the empty lines a body emptied by a save left, after the first line or the
  // option lines, blank lines after them included; so a blank line first after option lines, or
  // when the body would read as options (`bodyGap`).
  const start = afterLastContentLine(text, closing);
  const options = fence.options.trim() === "" ? "" : fence.options.replace(/\n[ \t>\n]*$/u, "\n");
  const gap = bodyGap(options, written) === "" ? "" : `${prefix.trimEnd()}\n`;
  return {
    start,
    end: closing,
    text: `\n${gap}${prefix}${fitToPlace(written, prefix)}\n`,
  };
}

/**
 * Delete the items before `next` when the list starts directly below text.
 * Markdown would treat `2. b` as part of the preceding paragraph, so change
 * the number to 1 before parsing the list again.
 *
 * For an empty item or a number with multiple digits, insert a blank line.
 * Return null when the usual deletion is enough.
 */
function deleteUnderText(
  text: string,
  first: PageBlock,
  next: PageBlock,
  base: number | null,
  above: Continued | null,
): GroupRegion | null {
  const start = markerStart(text, first);
  const end = markerStart(text, next);
  // When the first item would join the text too, the edit above the list adds the blank line.
  if (!joins(above, text.slice(end), true) || joins(above, text.slice(start), true)) return null;
  const line = firstLine(text.slice(end)).trimEnd();
  const marker = markerOf(line)!;
  const numbered = marker.number !== null;
  if (numbered && marker.text.length === 2 && line !== marker.text) {
    return { start, end: end + 1, text: "1", points: [{ old: null, base }] };
  }
  const front = frontAt(text, start);
  return {
    start: lineStart(text, start),
    end,
    text: `${front.trimEnd()}\n${front}`,
    points: numbered ? [{ old: end, base }] : [],
  };
}

/**
 * What the line right above a block does to its first line once the other edits are written. Null
 * when it stands apart, as under a blank line or the block's own ID comment. Text above a quote
 * also continues into a list that opens the quote.
 */
function aboveBlock(
  block: PageBlock,
  groups: EditGroup[],
  document: StartDocument,
  writer: BlockWriterContext,
): Continued | null {
  if (block.id !== null) return null;
  const { text } = document;
  const dot = block.key.lastIndexOf(".");
  const parent = dot < 0 ? null : document.byKey.get(block.key.slice(0, dot))!;
  const siblings = childrenOf(document, parent?.key ?? null);
  const at = siblings.indexOf(block);
  const edited = groups.find((group) => group.parent === (parent?.key ?? null) && group.to === at);
  const from = edited?.from ?? at;
  // Blocks added there bring their own blank line.
  if (edited !== undefined && from === at) return null;
  const shape = startListShape(block, text);
  const last = edited?.blocks.at(-1);
  if (last !== undefined) {
    if (isContainerText(lineBefore(text, block.range.start))) return null;
    if (joined(editShape(last, document, writer), shape) !== null) return null;
    return writtenKind(last, document, writer);
  }
  const left = siblings[from - 1];
  if (left !== undefined && joined(startListShape(left, text), shape) !== null) return null;
  if (from === 0 && parent?.data.type === "quote") {
    if (isContainerText(lineBefore(text, siblings[0]!.range.start))) return null;
    return aboveBlock(parent, groups, document, writer);
  }
  return textAbove(text, parent, siblings, from);
}

/** Items under a list: numbered from where they go, the whole list renumbered by a later pass. */
function listRegion(
  group: EditGroup,
  groups: EditGroup[],
  list: PageBlock,
  document: StartDocument,
  writer: BlockWriterContext,
): GroupRegion {
  const { text } = document;
  const { from, to, blocks } = group;
  const items = list.children;
  const shape = startListShape(list, text)!;
  const reference = items[Math.min(from, items.length - 1)]!;
  const prefix = continuationOf(frontAt(text, markerStart(text, reference)));
  const separator = shape.tight ? "\n" : `\n${prefix.trimEnd()}\n`;
  const start = list.data.type === "list" ? (list.data.start ?? 1) : 1;
  const base = from === 0 && isOrdered(shape.marker) ? start : null;
  const previous = from > 0 ? firstLine(writer.keptItem(items[from - 1]!.key).body) : null;
  const next = items[to];
  const numbered = isOrdered(shape.marker);

  if (blocks.length === 0) {
    const first = items[from]!;
    if (next === undefined) {
      // Checked: a list keeps an item, so `from` is past the first.
      return {
        start: blockEnd(text, items[from - 1]!),
        end: blockEnd(text, items[to - 1]!),
        text: "",
        points: numbered ? [{ old: markerStart(text, items[0]!), base: null }] : [],
      };
    }
    const points = numbered ? [{ old: markerStart(text, next), base }] : [];
    // The first item goes from its marker to the next one's, so the quote marks in front of the
    // list stay: an edit just above the list writes up to there.
    if (from === 0) {
      const above = aboveBlock(list, groups, document, writer);
      const underText = deleteUnderText(text, first, next, base, above);
      if (underText !== null) return underText;
    }
    if (from === 0 || !isContainerText(frontAt(text, first.range.start))) {
      return { start: first.range.start, end: next.range.start, text: "", points };
    }
    // The ID comment of the item after goes under the item before (checked: there is one).
    const comment = next.id === null ? "" : prefix + " ".repeat(contentIndent(previous!));
    return {
      start: lineStart(text, first.range.start),
      end: next.id === null ? lineStart(text, next.range.start) : next.range.start,
      text: comment,
      points,
    };
  }

  const written = writeItems(blocks, shape, start + from, previous, writer);
  const fitted = fitToPlace(written.text, prefix);
  const insertAt = from < items.length ? itemStart(text, items[from]!) : blockEnd(text, reference);
  let regionStart = insertAt;
  let lead = from < items.length ? "" : separator + prefix;
  if (from === 0 && !followsText(written.text)) {
    // An empty item written first, right under text, would make the text a heading.
    const above = aboveBlock(list, groups, document, writer);
    const first = markerStart(text, items[0]!);
    if (joins(above, written.text, true) && !joins(above, text.slice(first), true)) {
      const front = frontAt(text, first);
      regionStart = lineStart(text, first);
      lead = `${front.trimEnd()}\n${front}`;
    }
  }
  let end = from < to ? blockEnd(text, items[to - 1]!) : insertAt;
  let tail = from < to || next === undefined ? "" : separator + prefix;
  if (next !== undefined && next.id !== null) {
    // The ID comment of the item after goes under the last item written.
    const between = from < to ? text.slice(end, next.range.start) : tail;
    tail =
      between.slice(0, between.lastIndexOf("\n") + 1) +
      prefix +
      " ".repeat(contentIndent(written.lastLine!));
    end = next.range.start;
  }
  return {
    start: regionStart,
    end,
    text: lead + fitted + tail,
    points: numbered ? [{ old: null, base }] : [],
  };
}

/** Blocks at the top level, in a quote or under an item's text. */
function blockRegion(
  group: EditGroup,
  parent: PageBlock | null,
  document: StartDocument,
  writer: BlockWriterContext,
): GroupRegion {
  const { text } = document;
  const siblings = childrenOf(document, group.parent);
  const { from, to, blocks } = group;
  const written = blocks
    .map((block) => writeBlock(block, writer))
    .map((each, index) =>
      index === 0
        ? each
        : lineBreaks(blocks[index - 1]!, blocks[index]!, each, siblings, document, writer) + each,
    )
    .join("");
  const startsWithList =
    blocks[0] !== undefined &&
    editShape(blocks[0], document, writer) !== null &&
    followsText(written);
  const reference = siblings[Math.min(from, siblings.length - 1)];
  if (
    reference === undefined &&
    (parent?.data.type === "callout" || parent?.data.type === "colon-fence")
  ) {
    return { ...emptyBodyRegion(parent, blocks.length === 0 ? "" : written, text), points: [] };
  }
  if (reference === undefined && parent !== null) {
    // An item that holds only its first line: the blocks go after it, a list on the next line.
    const end = parent.range.end;
    if (blocks.length === 0) return { start: end, end, text: "", points: [] };
    const prefix = itemChildPrefix(text, parent);
    const gap = startsWithList ? "\n" : `\n${prefix.trimEnd()}\n`;
    return { start: end, end, text: `${gap}${prefix}${fitToPlace(written, prefix)}`, points: [] };
  }
  if (reference === undefined) {
    if (blocks.length === 0) {
      return { start: document.bodyStart, end: document.bodyStart, text: "", points: [] };
    }
    const rest = text.slice(document.bodyStart);
    // A closing frontmatter line with no line break after it gets one, so it stays its own line.
    const lead = document.bodyStart > 0 && text[document.bodyStart - 1] !== "\n" ? "\n" : "";
    return {
      start: document.bodyStart,
      end: document.bodyStart,
      text: `${lead}${written}${rest === "" ? "\n" : ""}`,
      points: [],
    };
  }
  const prefix = continuationOf(frontAt(text, reference.range.start));
  const blank = prefix.trimEnd();
  const left = siblings[from - 1];
  const right = siblings[to];
  const leftShape = left === undefined ? null : startListShape(left, text);
  // A list with an ID comment doesn't join the one above it: the comment stands between.
  const rightShape = right === undefined || right.id !== null ? null : startListShape(right, text);
  const rightPoint = (): RegionPoint => ({
    old: markerStart(text, right!.children[0]!),
    base: null,
  });

  const leftEnd = () => blockEnd(text, left!);

  if (blocks.length === 0) {
    const join = joined(leftShape, rightShape);
    const points = join?.ordered ? [rightPoint()] : [];
    if (join?.tight) {
      return {
        start: leftEnd(),
        end: right!.range.start,
        text: `\n${frontAt(text, right!.range.start)}`,
        points,
      };
    }
    return { ...deleteRegion(group, parent, siblings, document), points };
  }

  const firstBlock = blocks[0]!;
  const firstShape =
    editId(firstBlock, document) === null ? editShape(firstBlock, document, writer) : null;
  const leftJoin = joined(leftShape, firstShape);
  const rightJoin = joined(editShape(blocks[blocks.length - 1]!, document, writer), rightShape);
  const fitted = fitToPlace(written, prefix);
  let start = from < siblings.length ? siblings[from]!.range.start : blockEnd(text, reference);
  let lead = from < siblings.length ? "" : `\n${blank}\n${prefix}`;
  let end = from < to ? blockEnd(text, siblings[to - 1]!) : start;
  let tail = from < to || right === undefined ? "" : `\n${blank}\n${prefix}`;
  if (leftJoin?.tight) {
    start = leftEnd();
    lead = `\n${prefix}`;
  }
  if (
    leftJoin === null &&
    from < siblings.length &&
    !(firstBlock.kind === "keep" && firstBlock.key === siblings[from]!.key) &&
    joins(
      textAbove(text, parent, siblings, from),
      written,
      editShape(firstBlock, document, writer) !== null,
      from === 0 && fenceOptionsRunIn(text, parent),
    )
  ) {
    // Right under text the first block would continue: a blank line goes first, as under an
    // item that holds only its text. A block already there and kept stays as it is, and a list
    // that joins the one above it keeps the join's spacing.
    start = lineStart(text, siblings[from]!.range.start);
    lead = `${blank}\n${prefix}`;
  }
  if (rightJoin?.tight) {
    end = right!.range.start;
    tail = `\n${frontAt(text, right!.range.start)}`;
  } else if (tail === "") {
    // The block on the next line would continue the last one written: a blank line after it.
    // Not when it stood apart from the block right above it, and that block is kept, or was a
    // paragraph and a paragraph is written: a paragraph's text can't change what continues it.
    // A list or quote can end in a code block, which a line under it doesn't continue.
    const below = blockBelow(document, group.parent, to, end);
    const lastBlock = blocks[blocks.length - 1]!;
    const stood = siblings[to - 1]!;
    const asItStood =
      lastBlock.kind === "keep"
        ? lastBlock.key === stood.key
        : lastBlock.kind === "new" &&
          lastBlock.data.type === "paragraph" &&
          stood.data.type === "paragraph";
    const kept = lastBlock.kind === "keep" ? document.byKey.get(lastBlock.key)!.data : null;
    // HTML that stood above a blank line can still be open.
    const last =
      kept?.type === "opaque" && kept.source.trimStart().startsWith("<")
        ? sourceContinuedAs(kept.source)
        : writtenKind(lastBlock, document, writer);
    if (
      below !== null &&
      !asItStood &&
      joins(last, text.slice(below.range.start), below.data.type === "list")
    ) {
      tail = `\n${blank}`;
    }
  }
  const points: RegionPoint[] = [];
  if (leftJoin?.ordered) points.push({ old: null, base: null });
  if (rightJoin?.ordered) points.push(rightPoint());
  return { start, end, text: lead + fitted + tail, points };
}

/** The key of the start block an edit keeps or writes in its place, or null for an exact block. */
function startKey(block: EditBlock): string | null {
  return block.kind === "keep" ? block.key : block.kind === "new" ? block.continues : null;
}

/**
 * The line breaks written between two blocks: as many as stood between them on disk when both
 * were there, side by side in this order, so a heading right above its text, or a collection
 * block's link right under its marker, stays there. Otherwise, or when the block written below
 * would now continue the one above, a blank line.
 */
function lineBreaks(
  above: EditBlock,
  below: EditBlock,
  belowText: string,
  siblings: PageBlock[],
  document: StartDocument,
  writer: BlockWriterContext,
): string {
  const at = siblings.findIndex((sibling) => sibling.key === startKey(above));
  const next = siblings[at + 1];
  if (at < 0 || next === undefined || next.key !== startKey(below)) return "\n\n";
  const gap = document.text.slice(blockEnd(document.text, siblings[at]!), next.range.start);
  const count = gap.split("\n").length - 1;
  if (count > 1) return "\n".repeat(count);
  const isList = editShape(below, document, writer) !== null;
  return joins(writtenKind(above, document, writer), belowText, isList) ? "\n\n" : "\n";
}

/**
 * Where a block's own text ends. Inside a quote a block's range can run on over the blank quote
 * lines after it, to the start of the next block's line; those lines are its place's, not its own.
 */
export function blockEnd(text: string, block: PageBlock): number {
  const blank = continuationOf(frontAt(text, block.range.start)).replace(/[ \t]/gu, "");
  let end = block.range.end;
  for (;;) {
    const lineBreak = text.lastIndexOf("\n", end - 1);
    if (lineBreak < block.range.start) return end;
    if (text.slice(lineBreak + 1, end).replace(/[ \t]/gu, "") !== blank) return end;
    end = lineBreak - (text[lineBreak - 1] === "\r" ? 1 : 0);
  }
}

/** Whether option lines run straight into the body's text of the fence `parent`. */
function fenceOptionsRunIn(text: string, parent: PageBlock | null): boolean {
  if (parent === null) return false;
  return (
    namedBlockOpening(text, parent)?.optionsRunIn ??
    calloutOpening(text, parent)?.fence?.optionsRunIn ??
    false
  );
}

/**
 * What a line right under a block does to it.
 * - `open`: source as typed, which can be HTML that only a blank line ends. Any line can be more of it.
 * - `text`: a paragraph or an item's text line, which a line of text continues, and a `---` line
 *   makes a heading.
 * - `lazy`: a table, list or footnote, which a line of text continues as a new row, or as more of
 *   its last paragraph.
 * - `quote`: a quote or callout, which a line of text or a `>` line continues.
 * - `list-only`: a link definition. Under one, Core's parser reads a list that couldn't interrupt
 *   a paragraph as text.
 * - `first-line`: the opening line of a quoted callout. `joinsFirstLine` checks whether the next
 *   block would merge with it or turn it into a heading or table header.
 * - `fence-line`: a fence's first line or an option line, under which lines that read as options
 *   join the options.
 */
type Continued = "open" | "text" | "lazy" | "quote" | "list-only" | "first-line" | "fence-line";

/** What a line right under a block of this kind does to it, or null when it stands apart. */
function continuedAs(data: BlockData | EditBlockData): Continued | null {
  switch (data.type) {
    case "paragraph":
      return "text";
    case "table":
    case "list":
      return "lazy";
    case "quote":
    case "callout":
      return "quote";
    case "opaque":
      if (/^\[\^[^\]]*\]:/u.test(data.source)) return "lazy";
      return /^\[[^\]]*\]:/u.test(data.source) ? "list-only" : null;
    default:
      return null;
  }
}

/**
 * What a line right under a block's source as typed does to it. Only one closed comment is known
 * to stand apart, and a link definition on one line to be one; anything else may still be open.
 */
function sourceContinuedAs(source: string): Continued | null {
  const typed = source.trim();
  if (/^<!--(?:(?!-->)[^])*-->$/u.test(typed)) return null;
  return /^\[[^\]^][^\]]*\]:[ \t]*\S+$/u.test(typed) ? "list-only" : "open";
}

/** What a line right under a block an edit writes or keeps would do to it. */
function writtenKind(
  block: EditBlock,
  document: StartDocument,
  writer: BlockWriterContext,
): Continued | null {
  switch (block.kind) {
    case "keep":
      return continuedAs(document.byKey.get(block.key)!.data);
    case "new":
      return block.data.type === "source"
        ? sourceContinuedAs(block.data.text)
        : continuedAs(block.data);
    case "exact":
      return writeBlock(block, writer).startsWith(">") ? "quote" : "text";
  }
}

/**
 * Whether a block whose Markdown starts `markdown` would continue the block above it, standing on
 * the next line. A list can stand there when it could interrupt a paragraph. A fence, a heading
 * and an ID comment always can, a quote unless it's under a quote, and a divider unless it's under
 * a paragraph, which it would make a heading.
 */
function joins(
  above: Continued | null,
  markdown: string,
  isList: boolean,
  optionsRunIn = false,
): boolean {
  if (above === null) return false;
  if (above === "open") return true;
  if (above === "first-line") return joinsFirstLine(markdown);
  if (above === "fence-line") {
    return readsAsOptions(markdown) && !keepsOptionsRunIn(optionsRunIn, markdown);
  }
  if (isList) return !followsText(markdown);
  if (above === "list-only") return false;
  const line = firstLine(markdown).replace(/\r$/u, "");
  if (/^(?:`{3,}|~{3,}|#{1,6}(?:[ \t]|$)|<!--)/u.test(line)) return false;
  if (line.startsWith(">")) return above === "quote";
  if (/^(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u.test(line)) return false;
  if (/^(?:-[ \t]*){3,}$/u.test(line)) return above === "text";
  return true;
}

/**
 * The block that starts on the line after `end`, when no blank line stands between: the next
 * block after the place at `parent` and `to`, or after the nearest block around it that has one.
 */
function blockBelow(
  document: StartDocument,
  parent: string | null,
  to: number,
  end: number,
): PageBlock | null {
  const { text } = document;
  const next = text.startsWith("\r\n", end) ? end + 2 : text.startsWith("\n", end) ? end + 1 : -1;
  if (next < 0) return null;
  let key = parent;
  let at = to;
  for (;;) {
    const siblings = childrenOf(document, key);
    const below = siblings[at];
    if (below !== undefined) {
      // The next item of a list is never more of the block above it.
      if (below.data.type === "list-item") return null;
      return lineStart(text, below.range.start) === next ? below : null;
    }
    if (key === null) return null;
    const around = document.byKey.get(key)!;
    const dot = key.lastIndexOf(".");
    key = dot < 0 ? null : key.slice(0, dot);
    at = childrenOf(document, key).indexOf(around) + 1;
  }
}

/**
 * What stands on the line right above the block at `at`, with no blank line between, as a line
 * under it would continue it: the block before it, or for an item's first block, the item's text
 * line. Nothing when that block is on the marker's line, or when the marker line holds only the
 * marker: an item can start with one blank line only, so a second would leave it empty.
 */
function textAbove(
  text: string,
  parent: PageBlock | null,
  siblings: PageBlock[],
  at: number,
): Continued | null {
  const block = siblings[at]!;
  if (isContainerText(lineBefore(text, block.range.start))) return null;
  if (at > 0) return continuedAs(siblings[at - 1]!.data);
  if (parent?.data.type === "callout") {
    return calloutOpening(text, parent)?.fence === null ? "first-line" : "fence-line";
  }
  if (parent?.data.type === "colon-fence") return "fence-line";
  if (parent?.data.type !== "list-item") return null;
  const marker = markerStart(text, parent);
  if (lineStart(text, block.range.start) <= marker) return null;
  const line = firstLine(text.slice(marker)).replace(/\r$/u, "");
  return line.slice(markerOf(line)?.text.length ?? line.length).trim() === "" ? null : "text";
}

/**
 * A delete takes the blank line that goes with the block. When the block that moves up under the
 * text above would continue it, a blank line stays between them.
 */
function deleteRegion(
  group: EditGroup,
  parent: PageBlock | null,
  siblings: PageBlock[],
  document: StartDocument,
): TextRegion {
  const { text } = document;
  const { from, to } = group;
  const first = siblings[from]!;
  if (to < siblings.length) {
    const next = siblings[to]!;
    const above = textAbove(text, parent, siblings, from);
    // Strip the quote markers so `joinsFirstLine` can recognize heading underlines and link labels
    // that span lines.
    const nextText =
      above === "first-line"
        ? textWithoutContainers(text, next.range)
        : text.slice(next.range.start);
    if (joins(above, nextText, next.data.type === "list")) {
      return {
        start: lineStart(text, first.range.start),
        end: lineStart(text, next.range.start),
        text: `${continuationOf(frontAt(text, next.range.start)).trimEnd()}\n`,
      };
    }
    return isContainerText(frontAt(text, first.range.start))
      ? {
          start: lineStart(text, first.range.start),
          end: lineStart(text, next.range.start),
          text: "",
        }
      : { start: first.range.start, end: next.range.start, text: "" };
  }
  // The last blocks of their parent: the block below is outside it, if there's one right under.
  const end = blockEnd(text, siblings[to - 1]!);
  const below = blockBelow(document, group.parent, to, end);
  const above =
    from > 0
      ? continuedAs(siblings[from - 1]!.data)
      : parent?.data.type === "list-item"
        ? "text"
        : null;
  const keepApart =
    below !== null && joins(above, text.slice(below.range.start), below.data.type === "list")
      ? `\n${continuationOf(frontAt(text, first.range.start)).trimEnd()}`
      : "";
  if (from > 0) return { start: blockEnd(text, siblings[from - 1]!), end, text: keepApart };
  if (parent?.data.type === "list-item" && isContainerText(frontAt(text, first.range.start))) {
    // An item's last blocks go with the blank lines between them and its first line.
    return {
      start: afterLastContentLine(text, lineStart(text, first.range.start)),
      end,
      text: keepApart,
    };
  }
  return { start: first.range.start, end, text: "" };
}

/** The shape of a list an edit writes or keeps, or null for another block. */
function editShape(
  block: EditBlock,
  document: StartDocument,
  writer: BlockWriterContext,
): ListShape | null {
  switch (block.kind) {
    case "keep":
      return startListShape(document.byKey.get(block.key)!, document.text);
    case "new":
      return newListShape(block, writer);
    case "exact":
      return null;
  }
}

/** The block ID a block an edit writes or keeps carries. */
export function editId(block: EditBlock, document: StartDocument): string | null {
  const key = startKey(block);
  return key === null ? null : (document.byKey.get(key)?.id ?? null);
}
