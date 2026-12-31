/** The link and footnote definitions that moved blocks use: `[label]: url` and `[^label]: text`. */

import type { PageBlock, PageInline } from "../content-contract.js";
import { textWithoutContainers } from "../container-text.js";
import type { StartDocument } from "../page-edit/start-document.js";

export type Definition = {
  /** Normalized Markdown label, including the leading `^` for a footnote. */
  label: string;
  /** What follows the label's colon. */
  meaning: string;
  /** The whole definition as written. */
  text: string;
  block: PageBlock;
};

/** A definition's label and colon. */
export const DEFINITION = /^\[([^[\]]+)\]:/u;

/** Match link, image and footnote references. In `[label][^1]`, match the footnote separately. */
const REFERENCE = /(?<!\\)\[([^[\]]+)\](?:\[((?!\^)[^[\]]*)\])?/gu;

/** Match whole code spans so labels inside them stay unchanged. */
const REFERENCE_OR_CODE =
  /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|(?<!\\)\[([^[\]]+)\](?:\[((?!\^)[^[\]]*)\])?/gu;

/** The parenthesized destination and optional title after the text of an inline link. */
const INLINE_TARGET = /^\(\s*(?:<[^<>\n]*>|[^\s()<]*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/u;

/** Whether the brackets that end at `end` are the text of an inline link. A footnote never is. */
const isInlineLink = (source: string, end: number, text: string) =>
  !text.startsWith("^") && INLINE_TARGET.test(source.slice(end));

/** Match the entire reference, including any brackets nested in its text. */
export const WHOLE_REFERENCE = /^!?\[[\s\S]*\]$/u;

/** A label for comparing. It can wrap onto the next line, after the quote marks there. */
export const comparable = (label: string) =>
  label
    .replace(/\n[ \t>]*/gu, " ")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();

/** Every definition in a page, in order. */
function allDefinitions(document: StartDocument): Definition[] {
  const found: Definition[] = [];
  for (const block of document.byKey.values()) {
    if (block.data.type !== "opaque") continue;
    if (block.data.kind.type !== "footnote" && block.data.kind.type !== "link-definition") continue;
    // Skip the ID comment and strip the surrounding indentation and quote markers.
    const start = document.text.indexOf("[", block.range.start);
    const text = textWithoutContainers(document.text, { start, end: block.range.end }).trimEnd();
    const head = DEFINITION.exec(text);
    if (head === null) continue;
    const label = comparable(head[1]!);
    found.push({ label, meaning: text.slice(head[0].length).trim(), text, block });
  }
  return found;
}

/** The definitions in a page. Where two share a label, Markdown uses the first. */
export function definitionsIn(document: StartDocument): Map<string, Definition> {
  const found = new Map<string, Definition>();
  for (const definition of allDefinitions(document))
    if (!found.has(definition.label)) found.set(definition.label, definition);
  return found;
}

/** The labels a page defines more than once. */
export function labelsDefinedAgain(document: StartDocument): Set<string> {
  const first = new Set(
    definitionsIn(document)
      .values()
      .map(({ block }) => block),
  );
  const others = allDefinitions(document).filter(({ block }) => !first.has(block));
  return new Set(others.map(({ label }) => label));
}

/**
 * Where the page's definitions start. Only the parser can tell: in `- [map]: see below`, `[map]` is
 * a reference.
 */
function definitionStarts({ byKey, text }: StartDocument): Set<number> {
  const definitions = [...byKey.values()].filter(
    ({ data }) =>
      data.type === "opaque" &&
      (data.kind.type === "footnote" || data.kind.type === "link-definition"),
  );
  // An ID comment can stand in front.
  return new Set(definitions.map(({ range }) => text.indexOf("[", range.start)));
}

/** `item`'s source when it's a reference, which running text keeps as one piece of text. */
function referenceIn({ type, range }: PageInline, text: string): string | null {
  const source = text.slice(range.start, range.end);
  return type === "text" && WHOLE_REFERENCE.test(source) ? source : null;
}

/** Source ranges of references outside code in the selected blocks. */
function referenceRanges(blocks: PageBlock[], text: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  const visitInline = (items: PageInline[]): void => {
    for (const item of items) {
      if (referenceIn(item, text) !== null) ranges.push(item.range);
      if ("children" in item) visitInline(item.children);
    }
  };
  const visit = (block: PageBlock): void => {
    const { data } = block;
    if ("inline" in data) visitInline(data.inline);
    if (data.type === "callout") visitInline(data.title);
    if (data.type === "table") data.rows.flat().forEach(visitInline);
    if (data.type === "opaque" && data.kind.type === "footnote") ranges.push(block.range);
    block.children.forEach(visit);
  };
  blocks.forEach(visit);
  return ranges;
}

/**
 * Use the explicit label in `[text][label]`. For `[text][]` and `[text]`, use the text itself. Leave
 * out the brackets at the offsets that `skips` names.
 */
function labelsIn(source: string, skips: (offset: number) => boolean = () => false): string[] {
  const whole = /\]\[([^[\]]+)\]$/u.exec(source);
  const labels = [...source.matchAll(REFERENCE)]
    .filter(
      ({ 0: { length }, 1: text, 2: label, index }) =>
        !skips(index) && (label !== undefined || !isInlineLink(source, index + length, text!)),
    )
    .map(([, text, label]) => label || text!);
  return (whole ? [...labels, whole[1]!] : labels).map(comparable);
}

/**
 * What `item` shows when it's a reference to one of `definitions`: a link's text, or nothing for a
 * footnote or a picture. Null when it isn't one.
 */
export function shownByReference(
  item: PageInline,
  text: string,
  definitions: ReadonlyMap<string, Definition>,
): string | null {
  const source = referenceIn(item, text);
  if (source === null || !labelsIn(source).some((label) => definitions.has(label))) return null;
  if (/^(?:!|\[\^)/u.test(source)) return "";
  return source
    .replace(/\]\[[^[\]]*\]$/u, "]")
    .slice(1, -1)
    .replace(/\n[ \t>]*/gu, " ");
}

/**
 * Collect bracketed labels anywhere in the page outside the `gone` blocks, excluding labels that
 * introduce definitions.
 */
export function labelsWritten(document: StartDocument, gone: PageBlock[]): Set<string> {
  const starts = definitionStarts(document);
  const isGone = (offset: number) =>
    gone.some(({ range }) => range.start <= offset && offset < range.end);
  return new Set(labelsIn(document.text, (offset) => starts.has(offset) || isGone(offset)));
}

/** The labels `blocks` use, whether or not the page defines them. */
export function labelsUsed(
  blocks: PageBlock[],
  document: StartDocument,
  starts = definitionStarts(document),
): Set<string> {
  return new Set(
    referenceRanges(blocks, document.text).flatMap(({ start, end }) =>
      labelsIn(document.text.slice(start, end), (offset) => starts.has(start + offset)),
    ),
  );
}

/** Collect definitions referenced by the blocks, following references inside each definition. */
export function definitionsUsed(blocks: PageBlock[], document: StartDocument): Definition[] {
  const all = definitionsIn(document);
  const starts = definitionStarts(document);
  const used = new Map<string, Definition>();
  const add = (labels: Iterable<string>): void => {
    for (const label of labels) {
      const definition = all.get(label);
      if (definition === undefined || used.has(label)) continue;
      used.set(label, definition);
      add(labelsUsed([definition.block], document, starts));
    }
  };
  add(labelsUsed(blocks, document, starts));
  return [...used.values()];
}

/** Return the labels referenced in a footnote. Link definitions have none. */
export const labelsInNote = ({ label, text }: Definition): string[] =>
  label.startsWith("^") ? labelsIn(text.replace(DEFINITION, "")) : [];

/** Keep `label` if available. Otherwise use the first free numbered label, such as `map-2`. */
export function freeLabel(label: string, taken: Set<string>): string {
  for (let number = 2; ; number++) {
    const next = `${label}-${number}`;
    if (!taken.has(next)) return next;
  }
}

/**
 * Rename labels that have a different meaning in the destination. Reuse identical definitions
 * already there.
 */
export function labelsFor(
  definitions: Definition[],
  target: Map<string, Definition>,
  /** Labels that should stay plain text on the destination page. */
  plainThere: ReadonlySet<string> = new Set(),
  /** Reserve labels used on either page so a new definition can't turn plain text into a link. */
  written: Iterable<string> = [],
): { renamed: Map<string, string>; repeated: Set<string> } {
  const taken = new Set([
    ...target.keys(),
    ...plainThere,
    ...written,
    ...definitions.map(({ label }) => label),
  ]);
  const renamed = new Map<string, string>();
  const repeated = new Set<string>();
  const rename = (label: string): void => {
    const next = freeLabel(label, taken);
    taken.add(next);
    renamed.set(label, next);
  };
  for (const { label, meaning } of definitions) {
    const there = target.get(label);
    if (there === undefined && !plainThere.has(label)) continue;
    if (there?.meaning === meaning) repeated.add(label);
    else rename(label);
  }
  // Identical footnote text can refer to different links on each page. Follow references through
  // nested footnotes too.
  for (let before = -1; before !== renamed.size;) {
    before = renamed.size;
    for (const each of definitions) {
      if (!repeated.has(each.label)) continue;
      if (!labelsInNote(each).some((label) => renamed.has(label))) continue;
      repeated.delete(each.label);
      rename(each.label);
    }
  }
  return { renamed, repeated };
}

/** Update labels in a reference or definition without changing the visible link text. */
function relabelled(source: string, renamed: Map<string, string>): string {
  const head = DEFINITION.exec(source);
  const newHead = head && renamed.get(comparable(head[1]!));
  const start = head === null ? "" : newHead ? `[${newHead}]:` : head[0];
  const rest = source.slice(head?.[0].length ?? 0);
  const whole = /^(!?\[[\s\S]*\])\[([^[\]]+)\]$/u.exec(rest);
  const wholeLabel = whole && renamed.get(comparable(whole[2]!));
  if (whole && wholeLabel) return `${start}${whole[1]}[${wholeLabel}]`;
  let lastEnd = 0;
  const relabelledReference = (
    reference: string,
    code: string | undefined,
    text: string,
    label: string | undefined,
    at: number,
  ): string => {
    // In `[a [b] c][label]`, the pattern matches `[label]` separately. Replace only the label.
    const isLabel = at > lastEnd && rest[at - 1] === "]";
    lastEnd = at + reference.length;
    if (code !== undefined) return reference;
    const next = renamed.get(comparable(label || text));
    if (next === undefined) return reference;
    if (label === undefined && isInlineLink(rest, lastEnd, text)) return reference;
    return isLabel || (text.startsWith("^") && !label) ? `[${next}]` : `[${text}][${next}]`;
  };
  return start + rest.replace(REFERENCE_OR_CODE, relabelledReference);
}

/** Apply the new labels to references and definitions throughout the document. */
export function withLabels(document: StartDocument, renamed: Map<string, string>): string {
  if (renamed.size === 0) return document.text;
  const definitions = [...document.byKey.values()].filter(
    ({ data }) => data.type === "opaque" && data.kind.type === "link-definition",
  );
  const ranges = [
    ...referenceRanges(document.blocks, document.text),
    ...definitions.map(({ range }) => range),
  ].sort((left, right) => right.start - left.start);
  return ranges.reduce(
    (text, { start, end }) =>
      text.slice(0, start) + relabelled(text.slice(start, end), renamed) + text.slice(end),
    document.text,
  );
}
