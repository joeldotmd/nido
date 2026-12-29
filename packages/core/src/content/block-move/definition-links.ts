/** Find links in definitions and rename duplicate labels in moved blocks. */

import { unescapeDestination } from "../link-rewrite.js";
import type { ParsedBlock } from "../markdown/markdown-parser.js";
import { parsedLinks, type ParsedLink } from "../page-blocks.js";
import { comparable, DEFINITION, freeLabel, type Definition } from "./definitions.js";

/**
 * Match a link destination on the same line or the next. Angle brackets allow spaces in the
 * destination.
 */
const LINK_DEFINITION = /^(\[(?!\^)[^[\]]+\]:[\s>]*)(<[^>\n]*>|\S+)/u;
const TITLE = /^\s[\s>]*(?:"([\s\S]*)"|'([\s\S]*)'|\(([\s\S]*)\))\s*$/u;

/** Return the link defined by this block, or null if the block isn't a link definition. */
function definitionLink({ type, range }: ParsedBlock, source: string): ParsedLink | null {
  if (type !== "unknown") return null;
  // Skip any ID comment before the label.
  const from = source.indexOf("[", range.start);
  const match = from < 0 ? null : LINK_DEFINITION.exec(source.slice(from, range.end));
  if (match === null) return null;
  const [whole, head = "", destination = ""] = match;
  const inBrackets = destination.startsWith("<") ? 1 : 0;
  const start = from + head.length + inBrackets;
  const end = from + whole.length - inBrackets;
  const title = TITLE.exec(source.slice(from + whole.length, range.end));
  return {
    type: "link",
    href: unescapeDestination(source.slice(start, end)),
    title: title?.[1] ?? title?.[2] ?? title?.[3] ?? null,
    children: [],
    range: { start: from, end: range.end },
    targetRange: { start, end },
  };
}

/** Expose footnote contents and link destinations to `parsedLinks`, even in nested blocks. */
export function opened(block: ParsedBlock, source: string): ParsedBlock[] {
  const children = block.children.flatMap((child) => opened(child, source));
  if (block.type === "footnote-definition") return children;
  const link = definitionLink(block, source);
  return [link ? { ...block, type: "paragraph", inline: [link] } : { ...block, children }];
}

/**
 * Every link in `blocks`, including those in footnotes and link definitions, which `parsedLinks`
 * skips.
 */
export const linksAndDefinitions = (blocks: ParsedBlock[], source: string): ParsedLink[] =>
  parsedLinks(
    blocks.flatMap((block) => opened(block, source)),
    source,
  );

/**
 * Markdown uses the first definition of each label. Moving a block puts its definitions before
 * those copied from elsewhere on the page. Rename duplicates inside the block so references still
 * use the original definitions.
 */
export function renameRepeated(blocks: ParsedBlock[], source: string, outside: Definition[]) {
  const labels = new Set(outside.map(({ label }) => label));
  if (labels.size === 0) return [];
  const heads: { start: number; end: number; label: string }[] = [];
  const visit = ({ type, range, children }: ParsedBlock): void => {
    if (type === "footnote-definition" || type === "unknown") {
      const start = source.indexOf("[", range.start);
      const label = start < 0 ? undefined : DEFINITION.exec(source.slice(start, range.end))?.[1];
      if (label !== undefined)
        heads.push({ start: start + 1, end: start + 1 + label.length, label: comparable(label) });
    }
    children.forEach(visit);
  };
  blocks.forEach(visit);
  const taken = new Set([...labels, ...heads.map(({ label }) => label)]);
  return heads
    .filter(({ label }) => labels.has(label))
    .map(({ start, end, label }) => {
      const replacement = freeLabel(label, taken);
      taken.add(replacement);
      return { start, end, replacement };
    });
}
