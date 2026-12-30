/** Takes one recorded change back out of a page that may have changed since. Text in, text out. */

import { diffArrays } from "diff";
import type { PageBlock } from "../content-contract.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { MAX_CHANGES } from "../page-merge/line-up.js";
import { readDocument } from "../page-edit/start-document.js";
import { ownContent } from "./add-to-page.js";

/** Lines `from` to `to` of the first text, `to` excluded, become `lines`. */
type LineChange = { from: number; to: number; lines: string[] };

const linesOf = (text: string) => (text === "" ? [] : text.split(/(?<=\n)/u));
const isBlank = (line: string) => line.trim() === "";

function lineChanges(from: string[], to: string[]): LineChange[] | null {
  const parts = diffArrays(from, to, { maxEditLength: MAX_CHANGES });
  if (parts === undefined) return null;
  const changes: LineChange[] = [];
  let at = 0;
  let open: LineChange | null = null;
  for (const { added, removed, value } of parts) {
    if (!added && !removed) {
      at += value.length;
      open = null;
      continue;
    }
    if (open === null) {
      open = { from: at, to: at, lines: [] };
      changes.push(open);
    }
    if (added) open.lines.push(...value);
    else {
      at += value.length;
      open.to = at;
    }
  }
  return changes;
}

/** Where each of `count` lines is after `changes`, or null for one that's gone or was changed. */
function placesAfter(count: number, changes: LineChange[]): (number | null)[] {
  const places: (number | null)[] = [];
  let shift = 0;
  let next = 0;
  for (let line = 0; line < count; line++) {
    while (changes[next] !== undefined && changes[next]!.to <= line) {
      shift += changes[next]!.lines.length - (changes[next]!.to - changes[next]!.from);
      next++;
    }
    const change = changes[next];
    places.push(change !== undefined && line >= change.from ? null : line + shift);
  }
  return places;
}

/** A link to a heading or block, or the page ID in a link's title. */
const LINK_TARGET = /#|^nido:/u;

/**
 * Restore the original link targets in `now` while keeping later edits on the same line.
 * Return null if the move changed more than links or a target can't be matched safely.
 */
function withLinksBack(now: string, before: string, after: string): string | null {
  const [was, is, words] = [before, after, now].map((line) => line.split(/([\s()<>[\]|"']+)/u));
  if (was!.length !== is!.length) return null;
  const count = (items: string[], word: string) => items.filter((each) => each === word).length;
  const back = new Map<string, string>();
  for (const [index, word] of is!.entries()) {
    const old = was![index]!;
    if (old === word) continue;
    if (!LINK_TARGET.test(old) && !LINK_TARGET.test(word)) return null;
    if (count(words!, word) !== count(is!, word) || (back.get(word) ?? old) !== old) return null;
    back.set(word, old);
  }
  return words!.map((word) => back.get(word) ?? word).join("");
}

/**
 * Apply later edits to both versions of the page so undo preserves them.
 * Include edits to nearby lines and to lines where the move rewrote links.
 * Return null if no edits can be applied in place.
 */
function withEditsAround(
  before: string[],
  after: string[],
  undo: LineChange[],
  since: LineChange[],
): { before: string; after: string } | null {
  const [was, is] = [[...before], [...after]];
  const places = placesAfter(after.length, undo);
  let edited = false;
  for (const { from, to, lines } of since) {
    if (lines.length !== to - from) continue;
    for (const [index, line] of lines.entries()) {
      const at = from + index;
      let place = places[at]!;
      let old: string | null = line;
      if (place === null) {
        const change = undo.find((each) => each.from <= at && at < each.to)!;
        const earlier = undo.slice(0, undo.indexOf(change));
        const start = earlier.reduce(
          (sum, each) => sum + each.lines.length - (each.to - each.from),
          change.from,
        );
        // Use the original line only if exactly one line matches after restoring the links.
        const same = change.lines.flatMap((each, offset) =>
          withLinksBack(after[at]!, each, after[at]!) === each ? [start + offset] : [],
        );
        if (same.length !== 1) continue;
        place = same[0]!;
        old = withLinksBack(line, before[place]!, after[at]!);
      }
      if (old === null) continue;
      was[place] = old;
      is[at] = line;
      edited = true;
    }
  }
  return edited ? { before: was.join(""), after: is.join("") } : null;
}

/** Where lines go back in: beside a line that's still there or at the page's edge, or null. */
function insertionPlace(
  lines: string[],
  places: (number | null)[],
  at: number,
  end: number,
): number | null {
  const above = lines.findLastIndex((line, index) => index < at && !isBlank(line));
  const below = lines.findIndex((line, index) => index >= at && !isBlank(line));
  const edge = (above === -1 && at === 0) || (below === -1 && at === lines.length);
  const known = (index: number) => index !== -1 && places[index] !== null;
  if (!edge && !known(above) && !known(below)) return null;
  const before = at === 0 ? -1 : (places[at - 1] ?? null);
  if (before !== null) return before + 1;
  return at === lines.length ? end : (places[at] ?? null);
}

/** Whether the lines the change added were all deleted since, with nothing written in their place. */
function isGone(now: string, { before, after }: { before: string; after: string }): boolean {
  const [was, left, current] = [before, after, now].map((text) =>
    linesOf(text).filter((line) => !isBlank(line)),
  );
  const added = lineChanges(left!, was!)?.filter(({ from, to }) => to > from) ?? [];
  const since = lineChanges(left!, current!) ?? [];
  const deleted = since.filter(({ lines }) => lines.length === 0);
  return (
    added.length > 0 &&
    added.every(({ from, to }) => deleted.some((each) => each.from <= from && to <= each.to))
  );
}

/** Each block with what it's in, so a block that got into another one reads differently. */
function readings(text: string, parser: MarkdownSourceParser): string[] {
  const all: string[] = [];
  const read = (block: PageBlock, inside: string) => {
    const reading = `${inside}\n${JSON.stringify(ownContent(block))}`;
    all.push(reading);
    block.children.forEach((child) => read(child, reading));
  };
  readDocument(text, parser).blocks.forEach((block) => read(block, ""));
  return all;
}

/** How many more times `text` has each reading than `other`. */
function moreIn(text: string, other: string, parser: MarkdownSourceParser): Map<string, number> {
  const counts = new Map<string, number>();
  const count = (each: string, by: number) => {
    for (const reading of readings(each, parser)) {
      counts.set(reading, (counts.get(reading) ?? 0) + by);
    }
  };
  count(text, 1);
  count(other, -1);
  return counts;
}

export type TakenBack =
  | { text: string }
  /**
   * `gone`: it's taken back already, or what it added isn't there any more. `changed`: what it
   * added, or its place, changed.
   */
  | { refused: "gone" | "changed" };

/** Undo the change from `before` to `after` in the current text, preserving later edits. */
export function takeBackChange(
  now: string,
  change: { before: string; after: string },
  parser: MarkdownSourceParser,
): TakenBack {
  return takeBack(now, change, parser, true);
}

function takeBack(
  now: string,
  change: { before: string; after: string },
  parser: MarkdownSourceParser,
  mayHaveEditsAround: boolean,
): TakenBack {
  if (now === change.after) return { text: change.before };
  if (now === change.before) return { refused: "gone" };
  const lines = linesOf(change.after);
  const current = linesOf(now);
  const were = linesOf(change.before);
  const undo = lineChanges(lines, were);
  const since = lineChanges(lines, current);
  if (undo === null || since === null) return { refused: "changed" };
  if (isGone(now, change)) return { refused: "gone" };
  const places = placesAfter(lines.length, since);

  // What taking the change back does to the blocks, and what was done to them since.
  const wanted = moreIn(change.before, change.after, parser);
  const sinceThen = moreIn(now, change.after, parser);
  const returning = [...wanted].filter(([, more]) => more > 0);
  const areBack = returning.every(([reading, more]) => (sinceThen.get(reading) ?? 0) >= more);
  if (returning.length > 0 && areBack) return { refused: "gone" };
  const around = mayHaveEditsAround ? withEditsAround(were, lines, undo, since) : null;
  if (around !== null) return takeBack(now, around, parser, false);

  const text = [...current];
  for (const { from, to, lines: back } of undo.toReversed()) {
    const at = from === to ? insertionPlace(lines, places, from, current.length) : places[from]!;
    if (at === null) return { refused: "changed" };
    for (let line = from; line < to; line++) {
      if (places[line] !== at + line - from) return { refused: "changed" };
    }
    text.splice(at, to - from, ...back);
  }
  const result = text.join("");
  // Only that may differ: a block that got into another one, or was cut in two, reads differently.
  const made = moreIn(result, now, parser);
  const all = new Set([...wanted.keys(), ...made.keys()]);
  const reads = [...all].every((each) => (made.get(each) ?? 0) === (wanted.get(each) ?? 0));
  return reads ? { text: result } : { refused: "changed" };
}
