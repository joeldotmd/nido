/** Rewrite links in moved blocks so they still point to the same destinations. */

import { posix } from "node:path";
import type { LinkFragment, LinkTarget } from "../content-contract.js";
import type { LinkReference } from "../link-reference.js";
import {
  joinWikiTarget,
  markdownDestinationPath,
  markdownTargetParts,
  relativeLinkPath,
  unescapeDestination,
  wikiFullPath,
  wikiTargetParts,
} from "../link-rewrite.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { splice } from "../move-links.js";
import type { ParsedLink } from "../page-blocks.js";
import { readDocument } from "../page-edit/start-document.js";
import { linksAndDefinitions, renameRepeated } from "./definition-links.js";
import { DEFINITION, type Definition } from "./definitions.js";
import type { LinkOptions } from "./links-to-moved.js";
import type { TakenRun } from "./taken-run.js";

/** Source page path and Markdown file path. */
export type LeftPage = { path: string; file: string };

/**
 * Use the Markdown file path for a wiki link to the Nest root page. Other pages use their item
 * paths.
 */
export const wikiPathOf = ({ path, file }: LeftPage, keepExtension: boolean) =>
  wikiFullPath(path === "." ? file : path, keepExtension);

type Fit = LeftPage & {
  toFile: string;
  /** Map the original heading anchors and block IDs to their names in the destination. */
  along: ReadonlyMap<string, string>;
  options: LinkOptions;
};

/** Broken links Nido never follows, whose text isn't a path. */
const NOT_A_PATH = new Set(["unsafe-scheme", "office-app", "local-file"]);

const MARKDOWN_EXTENSION = /\.md$/iu;

function decoded(path: string): string | null {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

/** A link's place in a page: a heading's anchor or a block's ID. */
export const placeOf = (fragment: LinkFragment) =>
  fragment.kind === "heading" ? fragment.anchor : fragment.blockId;

const reaches = (target: LinkTarget, path: string) =>
  target.kind === "item" && target.path === path;

/** What to write for a Markdown destination, or null to leave it. */
async function markdownTarget(
  written: string,
  bracketed: boolean,
  { path, file, toFile, along, options }: Fit,
): Promise<string | null> {
  const href = unescapeDestination(written);
  const link: LinkReference = { kind: "markdown", href, title: null };
  const target = await options.resolve(file, link);
  const parts = markdownTargetParts(written);
  const folder = posix.dirname(toFile);
  const destination = (to: string, from: string) =>
    markdownDestinationPath(relativeLinkPath(folder, to, from), parts.path, bracketed) + parts.rest;
  if (target.kind === "fragment") {
    const { fragment } = target;
    const place = placeOf(fragment);
    const next = along.get(place);
    if (next !== undefined) return next === place ? null : `#${next}`;
    return destination(path, "");
  }
  if (target.kind === "external") return null;
  if (target.kind === "broken" && NOT_A_PATH.has(target.reason)) return null;
  if (target.kind === "item" && reaches(await options.resolve(toFile, link), target.path)) {
    return null;
  }
  const from = decoded(unescapeDestination(parts.path));
  if (!from || from.startsWith("/")) return null;
  return destination(posix.join(posix.dirname(file), from), from);
}

/** What to write for a wiki link's target, or null to leave it. */
async function wikiTarget(
  written: string,
  { path, file, toFile, along, options }: Fit,
): Promise<string | null> {
  const link: LinkReference = { kind: "wiki", target: written };
  const target = await options.resolve(file, link);
  const parts = wikiTargetParts(written);
  if (target.kind === "fragment") {
    const { fragment } = target;
    const place = placeOf(fragment);
    const next = along.get(place);
    if (next !== undefined) return next === place ? null : `#${next}`;
    return joinWikiTarget(parts, wikiPathOf({ path, file }, false));
  }
  if (target.kind !== "item") return null;
  if (reaches(await options.resolve(toFile, link), target.path)) return null;
  return joinWikiTarget(parts, wikiFullPath(target.path, MARKDOWN_EXTENSION.test(parts.path)));
}

type Edit = { start: number; end: number; replacement: string };

/** Return the source range and replacement for each link target that needs to change. */
async function linkEdits(links: ParsedLink[], source: string, fit: Fit): Promise<Edit[]> {
  const edits: Edit[] = [];
  for (const { type, targetRange } of links) {
    if (targetRange === null) continue;
    const { start, end } = targetRange;
    const written = source.slice(start, end);
    const replacement =
      type === "wiki-link"
        ? await wikiTarget(written, fit)
        : await markdownTarget(written, source[start - 1] === "<", fit);
    if (replacement !== null) edits.push({ start, end, replacement });
  }
  return edits;
}

/**
 * Apply the edits within `text`. Its first character is at `offset` in the full document passed to
 * the parser.
 */
const edited = (text: string, offset: number, edits: Edit[]) =>
  splice(
    text,
    edits
      .filter(({ start, end }) => start >= offset && end <= offset + text.length)
      .map((edit) => ({ ...edit, start: edit.start - offset, end: edit.end - offset })),
  );

/** The headings and block IDs in `text`, in order. */
export function placesIn(text: string, parser: MarkdownSourceParser) {
  const ids: string[] = [];
  const anchors: string[] = [];
  for (const { id, data } of readDocument(text, parser).byKey.values()) {
    if (id !== null) ids.push(id);
    if (data.type === "heading") anchors.push(data.anchor);
  }
  return { ids, anchors };
}

/**
 * Rewrite links in the blocks and their definitions relative to `toFile`. Use `along` for anchors
 * and IDs that change when the blocks move.
 */
export async function fitLinks(
  run: TakenRun,
  from: LeftPage,
  toFile: string,
  options: LinkOptions,
  along: ReadonlyMap<string, string>,
): Promise<TakenRun> {
  const fit = { ...from, toFile, along, options };
  // Parse the blocks and their definitions together, once. Without the definitions, `[^1](2024)`
  // reads as a link to `2024` instead of a footnote followed by text.
  const separator = "\n\n";
  const whole = [run.text, ...run.definitions.map(({ text }) => text)].join(separator);
  const blocks = options.parser.parse(whole, 0);
  const edits = await linkEdits(linksAndDefinitions(blocks, whole), whole, fit);
  const inside = blocks.filter(({ range }) => range.start < run.text.length);
  const repeated = renameRepeated(inside, whole, run.definitions);
  const definitions: Definition[] = [];
  let offset = run.text.length + separator.length;
  for (const definition of run.definitions) {
    const text = edited(definition.text, offset, edits);
    definitions.push({ ...definition, meaning: text.replace(DEFINITION, "").trim(), text });
    offset += definition.text.length + separator.length;
  }
  return { text: edited(run.text, 0, [...edits, ...repeated]), definitions };
}
