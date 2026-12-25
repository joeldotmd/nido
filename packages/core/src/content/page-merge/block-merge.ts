/**
 * Write each version in Nido's style before comparing words, so a difference in style alone isn't
 * a change. Edits that touch or overlap clash, and so does a result that no longer reads back as
 * one block.
 */

import { diffArrays } from "diff";
import type { BlockData, EditBlockData, EditInline, PageInline } from "../content-contract.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { inlineText } from "../page-edit/block-writer.js";
import type { MarkdownStyle } from "../page-edit/markdown-style.js";
import { readDocument } from "../page-edit/start-document.js";
import { MAX_CHANGES } from "./line-up.js";

/** Words, runs of spaces, and single other characters: the units the merge compares. */
export function wordTokens(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
}

/** Start tokens `start` to `end` replaced by `put`. */
type Change = { start: number; end: number; put: string[] };

/** The changes from `base` to `other`, or null past `maxChanges` added and removed tokens. */
function changes(base: string[], other: string[], maxChanges: number): Change[] | null {
  const parts = diffArrays(base, other, { maxEditLength: maxChanges });
  if (parts === undefined) return null;
  const found: Change[] = [];
  let at = 0;
  let open: Change | null = null;
  for (const part of parts) {
    if (!part.added && !part.removed) {
      at += part.value.length;
      open = null;
      continue;
    }
    if (open === null) {
      open = { start: at, end: at, put: [] };
      found.push(open);
    }
    if (part.removed) {
      at += part.value.length;
      open.end = at;
    } else open.put.push(...part.value);
  }
  return found;
}

/** Touching counts as overlapping: two insertions at one place have no safe order. */
const overlaps = (a: Change, b: Change) => a.start <= b.end && b.start <= a.end;
const isSame = (a: Change, b: Change) =>
  a.start === b.start && a.end === b.end && a.put.join("") === b.put.join("");

/**
 * Returns null when the edits touch or overlap, or when either side changed more than `maxChanges`
 * tokens, so a long text rewritten on both sides can't hold up the save.
 */
export function mergeWords(
  base: string,
  mine: string,
  theirs: string,
  maxChanges = MAX_CHANGES,
): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const start = wordTokens(base);
  const own = changes(start, wordTokens(mine), maxChanges);
  const other = changes(start, wordTokens(theirs), maxChanges);
  if (own === null || other === null) return null;
  for (const a of own) for (const b of other) if (overlaps(a, b) && !isSame(a, b)) return null;
  const all = [...own, ...other.filter((b) => !own.some((a) => isSame(a, b)))].sort(
    (a, b) => b.start - a.start,
  );
  const merged = [...start];
  for (const change of all) merged.splice(change.start, change.end - change.start, ...change.put);
  return merged.join("");
}

/** Mine, theirs or the one both agree on; `undefined` when each changed it differently. */
function mergeValue<T>(base: T, mine: T, theirs: T): T | undefined {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  return undefined;
}

/** Inline content as the editor would send it: what it can't edit, as its source. */
export function editInlineOf(inline: PageInline[], source: string): EditInline[] {
  return inline.map((item): EditInline => {
    switch (item.type) {
      case "text":
      case "code":
        return { type: item.type, value: item.value };
      case "emphasis":
      case "strong":
      case "strike":
      case "underline":
        return { type: item.type, children: editInlineOf(item.children, source) };
      case "link":
        return {
          type: "link",
          href: item.href,
          title: item.rawTitle,
          children: editInlineOf(item.children, source),
        };
      case "break":
        return { type: "break" };
      case "wiki-link":
      case "image":
      case "html":
        return { type: item.type, source: source.slice(item.range.start, item.range.end) };
    }
  });
}

export type BlockMergeOptions = { parser: MarkdownSourceParser; style: MarkdownStyle };

/** A merged block text read back as inline content, or null when it isn't one paragraph's text. */
function readInline(text: string, parser: MarkdownSourceParser): EditInline[] | null {
  if (text === "") return [];
  const { blocks } = readDocument(text, parser);
  const [only] = blocks;
  if (blocks.length !== 1 || only?.data.type !== "paragraph") return null;
  return editInlineOf(only.data.inline, text);
}

/** A version of a block: its data and the text its ranges point into. */
export type BlockVersion = { data: BlockData; source: string };

function inlineOf(version: BlockVersion, style: MarkdownStyle): string | null {
  const { data, source } = version;
  return "inline" in data ? inlineText(editInlineOf(data.inline, source), style) : null;
}

/**
 * Returns null when the two sides clash. `start` and `theirs` are the same kind of block, and a
 * task counts as a list item.
 */
export function mergeBlock(
  start: BlockVersion,
  theirs: BlockVersion,
  mine: EditBlockData,
  options: BlockMergeOptions,
): EditBlockData | null {
  const { style } = options;
  const inline = (startText: string | null, theirText: string | null, items: EditInline[]) => {
    if (startText === null || theirText === null) return null;
    const merged = mergeWords(startText, inlineText(items, style), theirText);
    return merged === null ? null : readInline(merged, options.parser);
  };
  const was = start.data;
  const now = theirs.data;
  switch (mine.type) {
    case "paragraph": {
      if (was.type !== "paragraph" || now.type !== "paragraph") return null;
      const merged = inline(inlineOf(start, style), inlineOf(theirs, style), mine.inline);
      return merged === null ? null : { type: "paragraph", inline: merged };
    }
    case "heading": {
      if (was.type !== "heading" || now.type !== "heading") return null;
      const depth = mergeValue(was.depth, mine.depth, now.depth);
      const merged = inline(inlineOf(start, style), inlineOf(theirs, style), mine.inline);
      return depth === undefined || merged === null
        ? null
        : { type: "heading", depth, inline: merged };
    }
    case "list-item": {
      if (was.type !== "list-item" || now.type !== "list-item") return null;
      const checked = mergeValue(was.checked, mine.checked, now.checked);
      const merged = inline(inlineOf(start, style), inlineOf(theirs, style), mine.inline);
      return checked === undefined || merged === null
        ? null
        : { type: "list-item", checked, inline: merged };
    }
    case "callout": {
      if (was.type !== "callout" || now.type !== "callout") return null;
      // Kinds compare in lower case, as they read.
      const kind = mergeValue(was.kind, mine.kind.toLowerCase(), now.kind);
      const title = (version: BlockVersion) =>
        version.data.type === "callout"
          ? inlineText(editInlineOf(version.data.title, version.source), style)
          : null;
      const merged = inline(title(start), title(theirs), mine.title);
      return kind === undefined || merged === null
        ? null
        : { type: "callout", kind, title: merged };
    }
    case "code": {
      if (was.type !== "code" || now.type !== "code") return null;
      const lang = mergeValue(was.lang, mine.lang, now.lang);
      const text = mergeWords(was.text, mine.text, now.text);
      return lang === undefined || text === null ? null : { type: "code", lang, text };
    }
    default:
      return null;
  }
}
