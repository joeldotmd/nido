/** Update incoming links to follow moved blocks. */

import { posix } from "node:path";
import type { LinkTarget } from "../content-contract.js";
import type { LinkReference } from "../link-reference.js";
import {
  joinWikiTarget,
  markdownDestinationPath,
  markdownTargetParts,
  relativeLinkPath,
  wikiTargetParts,
} from "../link-rewrite.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { linksIn, splice } from "../move-links.js";
import type { ParsedLink } from "../page-blocks.js";
import { linksAndDefinitions } from "./definition-links.js";
import { placeOf, wikiPathOf, type LeftPage } from "./fit-links.js";

/** Where a moved heading or block is now. */
export type NewPlace = {
  /** `id` is null for a page without one. */
  page: LeftPage & { id: string | null };
  /**
   * New heading anchor or block ID. Null means the block became the page title, so link to the page
   * itself.
   */
  name: string | null;
};

export type MovedPlaces = {
  from: LeftPage;
  /** Look up each destination by its original heading anchor or block ID. */
  places: ReadonlyMap<string, NewPlace>;
};

export type LinkOptions = {
  parser: MarkdownSourceParser;
  /** Resolve a link from `file` and return its target relative to the Nest root. */
  resolve(file: string, link: LinkReference): Promise<LinkTarget>;
};

const MARKDOWN_EXTENSION = /\.md$/iu;
/** A `nido:<id>` title, with the space before it. */
const NIDO_TITLE = /\s+(["'(])nido:([^"')\s]+)["')]/u;

function referenceOf(link: ParsedLink): LinkReference {
  if (link.type === "wiki-link") return { kind: "wiki", target: link.target };
  return link.type === "link"
    ? { kind: "markdown", href: link.href, title: link.title }
    : { kind: "markdown", href: link.src, title: null };
}

/** Skip parsing files that can't contain a link to a moved heading or block. */
export function mayLinkTo({ places }: MovedPlaces, text: string): boolean {
  return places.size > 0 && text.includes("#");
}

/** Rewrite the destination and any `nido:<id>` link title together. */
function pointed(link: ParsedLink, text: string, file: string, place: string, to: NewPlace) {
  const { start, end } = link.targetRange!;
  const written = text.slice(start, end);
  const { page, name } = to;
  // A link to the page itself needs a path because it has no fragment.
  const here = file === page.file && name !== null;
  if (link.type === "wiki-link") {
    const parts = wikiTargetParts(written);
    const path = here ? "" : wikiPathOf(page, MARKDOWN_EXTENSION.test(parts.path));
    const heading = name === null ? "" : name === place ? parts.heading : `#${name}`;
    return { start, end, replacement: joinWikiTarget({ ...parts, heading }, path) };
  }
  const parts = markdownTargetParts(written);
  const bracketed = text[start - 1] === "<";
  const path = parts.path.startsWith("/")
    ? `/${page.path}`
    : relativeLinkPath(posix.dirname(file), page.path, parts.path);
  const rest = name === null ? "" : name === place ? parts.rest : `#${name}`;
  const target = (here ? "" : markdownDestinationPath(path, parts.path, bracketed)) + rest;
  // The ID in a link title takes precedence over the path. Replace it with the new page ID or
  // remove it if the page has none.
  const after = text.slice(end, link.range.end);
  const title = link.type === "link" ? NIDO_TITLE.exec(after) : null;
  if (title === null) return { start, end, replacement: target };
  const upTo = title.index + title[0].length;
  const newTitle = page.id === null ? "" : title[0].replace(title[2]!, page.id);
  return {
    start,
    end: end + upTo,
    replacement: target + after.slice(0, title.index) + newTitle,
  };
}

/**
 * Return the revised Markdown and the number of links updated, or null if the links couldn't be
 * read.
 */
export async function pointToMoved(
  text: string,
  file: string,
  moved: MovedPlaces,
  { parser, resolve }: LinkOptions,
): Promise<{ text: string; links: number } | null> {
  if (!mayLinkTo(moved, text)) return { text, links: 0 };
  const links = linksIn(text, parser, linksAndDefinitions);
  if (links === null) return null;
  const edits = [];
  for (const link of links) {
    if (!link.targetRange) continue;
    const target = await resolve(file, referenceOf(link));
    const fragment =
      target.kind === "fragment"
        ? file === moved.from.file && target.fragment
        : target.kind === "item" && target.path === moved.from.path && target.fragment;
    const to = fragment && moved.places.get(placeOf(fragment));
    if (!fragment || !to) continue;
    edits.push(pointed(link, text, file, placeOf(fragment), to));
  }
  return { text: splice(text, edits), links: edits.length };
}
