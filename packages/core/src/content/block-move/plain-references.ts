/** Keep text such as `[docs]` plain when the destination defines a label the source page doesn't. */

import type { MarkdownSourceParser, ParsedBlock } from "../markdown/markdown-parser.js";
import { splice } from "../move-links.js";
import { eachInline, parsedLinks } from "../page-blocks.js";
import { opened } from "./definition-links.js";
import { comparable, DEFINITION, WHOLE_REFERENCE } from "./definitions.js";
import type { TakenRun } from "./taken-run.js";

const SEPARATOR = "\n\n";
const EXPLICIT_LABEL = /\]\[([^[\]]+)\]$/u;

/**
 * Return the positions to escape so the reference keeps its original meaning. `links` marks the
 * opening brackets of existing links and images.
 */
function escapesIn(reference: string, start: number, links: ReadonlySet<number>): number[] {
  const first = start + reference.indexOf("[");
  // Escape only the caret in `[^1](page)` so the link still works when the destination defines the
  // footnote.
  if (reference.startsWith("[^")) return [links.has(first) ? first + 1 : first];
  const label = EXPLICIT_LABEL.exec(reference);
  if (label === null) return [first];
  const second = start + label.index + 1;
  // If `[label](page)` is already a link, escape only the opening bracket of `[text]`.
  return links.has(second) ? [first] : [first, second];
}

/** Use the explicit label in `[text][label]` and the text itself in `[text]` or `[text][]`. */
const labelOf = (reference: string): string =>
  comparable(
    EXPLICIT_LABEL.exec(reference)?.[1] ??
      reference.replace(/^!?\[/u, "").replace(/\](?:\[\])?$/u, ""),
  );

function referencesIn(blocks: ParsedBlock[], source: string, labels: ReadonlySet<string>) {
  const found: { start: number; end: number }[] = [];
  const content = blocks.flatMap((block) => opened(block, source));
  eachInline(content, source, ({ type, range }) => {
    if (type !== "text") return;
    const text = source.slice(range.start, range.end);
    if (WHOLE_REFERENCE.test(text) && labels.has(labelOf(text))) found.push(range);
  });
  return found;
}

/** The offset of the first bracket of each link and image. */
function linkStarts(blocks: ParsedBlock[], source: string): Set<number> {
  const content = blocks.flatMap((block) => opened(block, source));
  return new Set(parsedLinks(content, source).map(({ range }) => source.indexOf("[", range.start)));
}

/**
 * Parse the moved text with the destination's extra definitions to find plain text that would
 * become a link, image, or footnote. Escape those references before moving the text.
 */
export function withPlainReferences(
  run: TakenRun,
  labels: ReadonlySet<string>,
  parser: MarkdownSourceParser,
): TakenRun {
  if (labels.size === 0) return run;
  const definitions = [...labels].map((label) => `[${label}]: x`).join(SEPARATOR);
  let texts = [run.text, ...run.definitions.map(({ text }) => text)];
  // Escaping a reference can uncover another one in its text.
  for (;;) {
    const moved = texts.join(SEPARATOR);
    const whole = moved + SEPARATOR + definitions;
    const links = linkStarts(parser.parse(moved, 0), moved);
    const escapes = referencesIn(parser.parse(whole, 0), whole, labels)
      .filter(({ end }) => end <= moved.length)
      .flatMap(({ start, end }) => escapesIn(whole.slice(start, end), start, links));
    if (escapes.length === 0) break;
    let offset = 0;
    texts = texts.map((text) => {
      const from = offset;
      offset += text.length + SEPARATOR.length;
      const edits = escapes
        .filter((at) => at >= from && at < from + text.length)
        .map((at) => ({ start: at - from, end: at - from, replacement: "\\" }));
      return splice(text, edits);
    });
  }
  const [text = "", ...rest] = texts;
  return {
    text,
    definitions: run.definitions.map((definition, index) => {
      const written = rest[index]!;
      return { ...definition, meaning: written.replace(DEFINITION, "").trim(), text: written };
    }),
  };
}
