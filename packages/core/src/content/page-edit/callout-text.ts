/**
 * A callout's or a named block's first lines, as written and as an edit writes them. A callout is
 * written `> [!KIND] Title` or `:::{kind} Title`; one an edit continues keeps the way it was
 * written, and a new one is written `> [!NOTE]`. A named block is written `:::{name} argument`; one
 * an edit continues keeps its first line and option lines.
 */

import type { EditBlockData, PageBlock } from "../content-contract.js";
import { optionsText, readsAsOptions } from "../page-blocks.js";
import { pastContainers, textWithoutContainers } from "../container-text.js";
import { continuationOf, frontAt } from "./block-place.js";
import { markerOf } from "./list-items.js";

export type CalloutData = Extract<EditBlockData, { type: "callout" }>;

/** How a start callout was written. */
export type CalloutOpening = {
  /** Where its marker starts: the `[` of `[!NOTE]`, or the `{` of `:::{note}`. */
  markStart: number;
  /** Where its first line ends, before the line break. */
  lineEnd: number;
  /** The kind as written, its letters as they are. */
  kind: string;
  /** The `-` or `+` right after the kind, which says the callout starts folded or open; or "". */
  fold: string;
  /**
   * For a fence: its colons, the text between its first line and its body, which holds its option
   * lines, and whether option lines run straight into its body's text (`optionsRunIn`). Null for a
   * callout written in a quote.
   */
  fence: { colons: string; options: string; optionsRunIn: boolean } | null;
};

const QUOTE_MARK = /^([ \t>]*)\[!(\w+)\]((?:[-+](?=[ \t]|$))?)/u;
const FENCE_MARK = /^([ \t>]*)(:{3,})\{(\w+)\}/u;

/** Where the line after `offset` starts, or the text's end. */
function nextLine(text: string, offset: number): number {
  const at = text.indexOf("\n", offset);
  return at === -1 ? text.length : at + 1;
}

/** Where a fenced block's closing line starts: the line its range ends on. */
export function closingLineStart(text: string, block: PageBlock): number {
  return text.lastIndexOf("\n", block.range.end - 1) + 1;
}

/** How a start callout's first line is written; null when it isn't a callout's. */
export function calloutOpening(text: string, block: PageBlock): CalloutOpening | null {
  if (block.data.type !== "callout") return null;
  const lineStart = firstLineStart(text, block);
  const lineEnd = firstLineEnd(text, block, lineStart);
  const line = text.slice(lineStart, lineEnd);
  const quoted = QUOTE_MARK.exec(line);
  if (quoted) {
    return {
      markStart: lineStart + quoted[1]!.length,
      lineEnd,
      kind: quoted[2]!,
      fold: quoted[3]!,
      fence: null,
    };
  }
  const fenced = FENCE_MARK.exec(line);
  if (!fenced) return null;
  return {
    markStart: lineStart + fenced[1]!.length + fenced[2]!.length,
    lineEnd,
    kind: fenced[3]!,
    fold: "",
    fence: {
      colons: fenced[2]!,
      options: fenceOptions(text, block, lineStart, fenced[1]!),
      optionsRunIn: optionsRunIn(text, block, lineStart, fenced[1]!),
    },
  };
}

/** Where a block's first line starts: its own start, or the line after its ID comment. */
function firstLineStart(text: string, block: PageBlock): number {
  return block.id === null ? block.range.start : nextLine(text, block.range.start);
}

/** Where the line that starts at `lineStart` ends, before its line break, within `block`. */
function firstLineEnd(text: string, block: PageBlock, lineStart: number): number {
  const lineBreak = text.indexOf("\n", lineStart);
  const end = lineBreak === -1 || lineBreak > block.range.end ? block.range.end : lineBreak;
  return text[end - 1] === "\r" ? end - 1 : end;
}

/**
 * A fence's option lines: from the line after its first to its body, or to its closing line, each
 * without what its place puts in front of it (`before` the colons on the first line, then the
 * place's indent and quote marks), which the writer puts back.
 */
function fenceOptions(text: string, block: PageBlock, lineStart: number, before: string): string {
  const bodyStart = block.children[0]?.range.start ?? closingLineStart(text, block);
  const optionsEnd = text.lastIndexOf("\n", bodyStart - 1) + 1;
  const optionsStart = Math.min(nextLine(text, lineStart), optionsEnd);
  return withoutPlace(text, optionsStart, optionsEnd, lineStart, before);
}

/**
 * Whether option lines run straight into a fence's first body paragraph, with no blank line
 * between. Core reads them as the paragraph's first lines, so the body keeps them so while text
 * still follows them (`bodyGap`).
 */
function optionsRunIn(text: string, block: PageBlock, lineStart: number, before: string): boolean {
  const first = block.children[0];
  if (first === undefined) return false;
  const from = text.lastIndexOf("\n", first.range.start - 1) + 1;
  return readsAsOptions(withoutPlace(text, from, closingLineStart(text, block), lineStart, before));
}

/** The lines from `start` to `end` without what the fence's place puts in front of each. */
function withoutPlace(
  text: string,
  start: number,
  end: number,
  lineStart: number,
  before: string,
): string {
  const prefix = continuationOf(frontAt(text, lineStart) + before);
  return text
    .slice(start, end)
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line.trimStart()))
    .join("\n");
}

/** How a start named block (`:::{name} argument`) was written. */
export type NamedBlockOpening = {
  /** Its name and argument as the Page document reads them. */
  name: string;
  argument: string | null;
  /** Its first line from the `{`, as written. */
  mark: string;
  colons: string;
  /** The text between its first line and its body: its option lines. */
  options: string;
  /** Whether option lines run straight into its body's text. */
  optionsRunIn: boolean;
};

const NAMED_MARK = /^([ \t>]*)(:{3,})(\{[^}\s]+\}.*)$/u;

/** How a start named block's first lines are written; null when the block isn't one. */
export function namedBlockOpening(text: string, block: PageBlock): NamedBlockOpening | null {
  if (block.data.type !== "colon-fence") return null;
  const lineStart = firstLineStart(text, block);
  const line = text.slice(lineStart, firstLineEnd(text, block, lineStart));
  const fenced = NAMED_MARK.exec(line);
  if (!fenced) return null;
  return {
    name: block.data.name,
    argument: block.data.argument,
    mark: fenced[3]!,
    colons: fenced[2]!,
    options: fenceOptions(text, block, lineStart, fenced[1]!),
    optionsRunIn: optionsRunIn(text, block, lineStart, fenced[1]!),
  };
}

/**
 * What a code block's or a closed source fence's first line holds after its language or `{name}`:
 * a code block's extra info (`title=x`), a fence's argument. Null when there's none, and for
 * other blocks. A kind change carries it over, so nothing written is dropped.
 */
export function openingRest(text: string, block: PageBlock): string | null {
  const start =
    block.id === null ? block.range.start : pastContainers(text, nextLine(text, block.range.start));
  const line = text.slice(start, firstLineEnd(text, block, start));
  const rest =
    block.data.type === "code"
      ? /^(?:`{3,}|~{3,})[ \t]*\S*[ \t]+(.*)$/u.exec(line)
      : block.data.type === "opaque" && block.data.kind.type === "fence"
        ? /^:{3,}\{[^}]*\}[ \t]*(.*)$/u.exec(line)
        : null;
  const value = rest?.[1]?.trim() ?? "";
  return value === "" ? null : value;
}

/**
 * A closed fence shown as its source: its first and closing lines, as at the top level, and whether
 * its body may be written right after a quote mark with no space (`tightQuote`).
 */
export type SourceFence = { first: string; closing: string; tightQuote: boolean };

// A quote mark at a line's start, after any other quote marks or list markers, with no space or tab
// after it. Another `>` after it counts: `>> a` is a quote in a quote, with the outer `>` tight.
const TIGHT_QUOTE = /^(?:[ \t]*(?:>|(?:[*+-]|\d{1,9}[.)])(?=[ \t])))*[ \t]*>(?![ \t\r\n])/mu;

/**
 * Whether a fence's body may be written right after a `>` with no space, where the quote's marker
 * takes a space of the body's indent. A save writes a run of blocks with the mark of its first,
 * and a fence can move, so any such mark in the file counts, not only the fence's own.
 */
const tightQuoteIn = (text: string) => TIGHT_QUOTE.test(text);

/**
 * A start block's `SourceFence`, or null when it's neither a closed fence shown as its source nor a
 * code block. A code block gets new colon fence lines, as it becomes one.
 */
export function sourceFence(text: string, block: PageBlock): SourceFence | null {
  if (block.data.type === "code") {
    const rest = openingRest(text, block);
    const first = rest === null ? ":::{code}" : `:::{code} ${rest}`;
    return { first, closing: ":::", tightQuote: tightQuoteIn(text) };
  }
  if (block.data.type !== "opaque" || block.data.kind.type !== "fence") return null;
  const start =
    block.id === null ? block.range.start : pastContainers(text, nextLine(text, block.range.start));
  const lines = textWithoutContainers(text, { start, end: block.range.end })
    .replace(/\s+$/u, "")
    .split("\n");
  return {
    first: lines[0]!,
    closing: lines[lines.length - 1]!,
    tightQuote: tightQuoteIn(text),
  };
}

/** The colons of a fence's first and closing lines, as the start block has them. */
export function fenceColons(text: string, block: PageBlock): string | null {
  return (
    calloutOpening(text, block)?.fence?.colons ?? namedBlockOpening(text, block)?.colons ?? null
  );
}

// A line of colons alone, which ends a fence with as many colons or fewer, wherever it stands: in
// code too, as a fence's end is looked for before the lines inside it are read. Text still to get a
// list or quote prefix can't tell which lines end one, so every such line counts.
const COLON_LINE = /^[ \t>]*(:{3,})[ \t]*\r?$/gmu;

// The same, for a fence's own body, whose lines get the fence's prefix in front: up to three
// spaces, then the colons. Four, or a quote mark, make a line that doesn't end it; a tab reaches the
// next tab stop, which a prefix can bring within three columns, so a tab still counts. Right after a
// `>` with no space, four count too: the quote's marker takes the first (`tightQuoteIn`).
const BODY_COLON_LINE = /^(?: {0,3}|[ \t]*\t[ \t]*)(:{3,})[ \t]*\r?$/gmu;
const QUOTED_BODY_COLON_LINE = /^(?: {0,4}|[ \t]*\t[ \t]*)(:{3,})[ \t]*\r?$/gmu;

function colonsOn(written: string, lines: RegExp): number {
  let most = 0;
  for (const match of written.matchAll(lines)) most = Math.max(most, match[1]!.length);
  return most;
}

/**
 * The most colons on a line of `written` that holds nothing else: a fence's closing line, which
 * would end a fence around it with no more colons; 0 for none. A line of colons with text after it
 * isn't one, and neither is a fence's first line, which takes the colons of its closing line.
 */
export function mostColons(written: string): number {
  return colonsOn(written, COLON_LINE);
}

/**
 * `mostColons` for a fence's own body, where only a line the fence would read as its end counts;
 * `tightQuote` when it may be written right after a `>` with no space (`SourceFence`).
 */
export function mostBodyColons(body: string, tightQuote: boolean): number {
  return colonsOn(body, tightQuote ? QUOTED_BODY_COLON_LINE : BODY_COLON_LINE);
}

/**
 * The colons of a fence around `inside`: `least`, or one more than the most a fence inside it has,
 * since a fence inside another takes fewer colons than it.
 */
function colonsAround(inside: string, least: string): string {
  const most = mostColons(inside);
  return most < least.length ? least : ":".repeat(most + 1);
}

/**
 * A named block's text as it would stand at the top level: `:::{name} argument`, then its body,
 * `inside`, already written, and its closing colons. One that continues a start named block keeps
 * its first line as written when its name and argument are the same, and its option lines.
 */
export function namedBlockText(
  name: string,
  argument: string | null,
  inside: string,
  opening: NamedBlockOpening | null,
): string {
  const same = opening !== null && opening.name === name && opening.argument === argument;
  const mark = same ? opening.mark : `{${name}}${argument === null ? "" : ` ${argument}`}`;
  const options = opening?.options ?? "";
  const colons = colonsAround(inside, opening?.colons ?? ":::");
  const body =
    inside === "" ? "" : `${bodyGap(options, inside, opening?.optionsRunIn ?? false)}${inside}\n`;
  return `${colons}${mark}\n${options}${body}${colons}`;
}

/**
 * Whether `inside`, written right under a fence's first line where option lines ran straight into
 * the body's text, keeps them so: lines that read as options with text right after them. Written
 * with no blank line, Core reads them as the first lines of its first paragraph, as before.
 */
export function keepsOptionsRunIn(optionsRunIn: boolean, inside: string): boolean {
  if (!optionsRunIn) return false;
  const options = optionsText(inside);
  const rest = inside.slice(options.length);
  return options !== "" && rest !== "" && !rest.startsWith("\n");
}

/**
 * What goes between a fence's option lines and its body, `inside`: a blank line when the last
 * option line holds text, or when there are none and the body's first lines would read as options,
 * so the body stays the body. Not when option lines ran straight into the start body's text
 * (`optionsRunIn`) and text still follows them: they stay as written.
 */
export function bodyGap(options: string, inside: string, optionsRunIn = false): string {
  if (options === "") {
    return readsAsOptions(inside) && !keepsOptionsRunIn(optionsRunIn, inside) ? "\n" : "";
  }
  const last = options.replace(/\n$/u, "").split("\n").pop()!;
  return last.trim() === "" ? "" : "\n";
}

/**
 * The kind as the edit writes it: as written when it's the start callout's kind, whatever its
 * letters; otherwise in capitals in a quote and in lower case in a fence.
 */
function kindText(kind: string, opening: CalloutOpening | null): string {
  if (opening !== null && opening.kind.toLowerCase() === kind.toLowerCase()) return opening.kind;
  return opening?.fence ? kind.toLowerCase() : kind.toUpperCase();
}

/**
 * A callout's marker and title: `[!NOTE] Title`, or `{note} Title` in a fence. A start callout's
 * `-` or `+` stays right after its kind.
 */
export function calloutMark(kind: string, title: string, opening: CalloutOpening | null): string {
  const written = kindText(kind, opening);
  const mark = opening?.fence ? `{${written}}` : `[!${written}]${opening?.fold ?? ""}`;
  return title === "" ? mark : `${mark} ${title}`;
}

/**
 * Link definitions, indented code, and some standalone HTML tags can become part of the opening
 * line. Footnote definitions can follow it directly.
 */
const NEEDS_EMPTY_LINE =
  /^(?: {4}| {0,3}(?:\t|\[(?!\^)(?:[^[\]\\]|\\[\s\S])+\]:|<\/?[a-z](?:"[^"\n]*"|'[^'\n]*'|[^<>"'\n])*>[ \t]*(?:\n|$)))/iu;

/** A line of `=` or `-`, which makes the text above it a heading. */
const UNDERLINE = /^ {0,3}\t?(?:=+|-+)[ \t]*$/u;

/** A table delimiter can turn the callout opening into a table header. */
const TABLE_DELIMITER =
  /^ {0,3}(?=.*[|:])\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/u;

/** Stop looking for an underline once the first paragraph ends. */
const ENDS_PARAGRAPH =
  /^(?:[ \t]*$| {0,3}(?:#{1,6}(?:[ \t]|$)|>|`{3,}[^`]*$|~{3}|<!--|<\?|(?:[-*+]|1[.)])[ \t]+\S|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$))/u;

/** Check whether the first paragraph ends with a heading underline. */
function isUnderlined(lines: string[]): boolean {
  for (const line of lines) {
    if (UNDERLINE.test(line)) return true;
    if (ENDS_PARAGRAPH.test(line)) return false;
  }
  return false;
}

/**
 * Check whether the body needs a blank `>` line after the callout opening. Without it, Markdown can
 * read the opening as a heading or table header, or merge it with the first block. Pass `body`
 * without the callout's `>` markers.
 */
export function joinsFirstLine(body: string): boolean {
  const lines = body.replace(/\r\n?/gu, "\n").split("\n");
  const line = lines[0]!;
  if (NEEDS_EMPTY_LINE.test(lines.join("\n")) || TABLE_DELIMITER.test(line)) return true;
  if (isUnderlined(lines)) return true;
  const marker = markerOf(line);
  const words = marker === null ? "" : line.slice(marker.text.length);
  // Only a list item: `3.14` starts a paragraph.
  if (marker === null || !/^(?:[ \t]|$)/u.test(words)) return false;
  return (marker.number !== null && marker.number !== 1) || words.trim() === "";
}

/**
 * A callout's text as it would stand at the top level: its first line, then its body, `inside`,
 * already written. In a quote, each line of the body gets `> `; in a fence, the body goes between
 * the option lines and the closing colons.
 */
export function calloutText(
  kind: string,
  title: string,
  inside: string,
  opening: CalloutOpening | null,
): string {
  const mark = calloutMark(kind, title, opening);
  if (opening?.fence) {
    const { options } = opening.fence;
    const colons = colonsAround(inside, opening.fence.colons);
    const body =
      inside === "" ? "" : `${bodyGap(options, inside, opening.fence.optionsRunIn)}${inside}\n`;
    return `${colons}${mark}\n${options}${body}${colons}`;
  }
  if (inside === "") return `> ${mark}`;
  const quoted = inside
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
  return `> ${mark}\n${joinsFirstLine(inside) ? ">\n" : ""}${quoted}`;
}
