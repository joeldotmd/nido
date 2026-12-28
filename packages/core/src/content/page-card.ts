// Look for the first local picture in the first 64 KiB of the page. If none qualifies, use the
// opening words.

import { join, posix } from "node:path";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import type { IdMap } from "./id-map.js";
import { resolveLink } from "./link-resolution.js";
import type { ListItemsFileSystem } from "./listing.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { mediaInfoFor } from "./media-types.js";
import { firstWords, parsedLinks } from "./page-blocks.js";
import { readStart } from "./page-head-cache.js";

export interface PageCard {
  /** Path to the picture relative to the Nest root, or null if no picture qualifies. */
  picture: string | null;
  /** The page's first words, or null when it has a picture or no text. */
  text: string | null;
}

export interface PageCardOptions {
  idMap?: IdMap;
  fs: ListItemsFileSystem;
}

/** About twice what a card has room for. */
const WORDS_LIMIT = 300;

/**
 * Most cards need only the start of the page. Parse a small section first, then expand it if the
 * card needs more.
 */
const FIRST_PIECE = 1024;

/**
 * Skip obvious HTTP, HTTPS, and data URLs when looking for local pictures. If the description
 * contains brackets, code, HTML, or escapes, let the Markdown parser find the actual destination.
 */
const MAYBE_LOCAL_PICTURE = /!\[(?![^[\]\\`<\n]*\]\((?:https?|data):)/giu;

function mayHaveLocalPicture(source: string, from: number): boolean {
  MAYBE_LOCAL_PICTURE.lastIndex = from;
  return MAYBE_LOCAL_PICTURE.test(source);
}

const NO_CARD: PageCard = { picture: null, text: null };

/** The path of the picture `src` names in the page at `pagePath`, or null for anything else. */
async function pictureAt(
  nestRoot: string,
  pagePath: string,
  src: string,
  { idMap = new Map(), fs }: PageCardOptions,
): Promise<string | null> {
  const link = await resolveLink(
    nestRoot,
    pagePath,
    { kind: "markdown", href: src, title: null },
    // Only the target's path is used, so the Nest needs no ID here.
    { nestId: nestRoot, idMap, fs },
    // Skip unreadable paths so one broken link can't stop the gallery from loading.
  ).catch(() => null);
  if (link?.kind !== "item") return null;
  const { preview } = mediaInfoFor(posix.basename(link.path));
  if (preview !== "image" && preview !== "svg") return null;
  const entry = await fs.stat(join(nestRoot, link.path)).catch(() => null);
  return entry?.kind === "file" ? link.path : null;
}

/**
 * Stop at the first blank line at least `length` characters into the body to avoid splitting a
 * paragraph. If there's no such line, return all of `source`.
 */
function upTo(source: string, bodyStart: number, length: number): string {
  const blank = /\n[ \t]*\r?\n/gu;
  blank.lastIndex = bodyStart + length;
  const found = blank.exec(source);
  return found === null ? source : source.slice(0, found.index + 1);
}

/** Build a gallery card from the opening Markdown of the file at `pagePath`. */
export async function cardOfPage(
  nestRoot: string,
  pagePath: string,
  source: string,
  title: string,
  options: PageCardOptions,
): Promise<PageCard> {
  const bodyStart = frontmatterBounds(source)?.bodyStart ?? 0;
  const tried = new Set<string>();
  for (let length = FIRST_PIECE; ; length *= 4) {
    const piece = upTo(source, bodyStart, length);
    const blocks = mdastParser.parse(piece, bodyStart);
    for (const link of parsedLinks(blocks, piece)) {
      if (link.type !== "image" || tried.has(link.src)) continue;
      tried.add(link.src);
      const picture = await pictureAt(nestRoot, pagePath, link.src, options);
      if (picture !== null) return { picture, text: null };
    }
    const isWhole = piece.length === source.length;
    if (!isWhole && mayHaveLocalPicture(source, piece.length)) continue;
    const text = firstWords(blocks, piece, title, WORDS_LIMIT);
    // Trimming a trailing space can leave a full preview one character short. There's no need to
    // parse more text.
    if (isWhole || [...text].length >= WORDS_LIMIT - 1) {
      return { picture: null, text: text || null };
    }
  }
}

/**
 * Return an empty card if the file can't be read or the frontmatter has no closing line within the
 * part we read.
 */
export async function readPageCard(
  nestRoot: string,
  item: { path: string; title: string; representation: "page-container" | "standalone-markdown" },
  options: PageCardOptions,
): Promise<PageCard> {
  const pagePath =
    item.representation === "page-container" ? posix.join(item.path, "page.md") : item.path;
  const start = await readStart(join(nestRoot, pagePath), options.fs, { withText: true }).catch(
    () => null,
  );
  if (start === null) return NO_CARD;
  // `readText` keeps a leading BOM; the streamed read drops it.
  const source = start.text.replace(/^\uFEFF/u, "");
  // Don't use unfinished frontmatter as preview text.
  if (/^---[ \t]*\r?\n/u.test(source) && frontmatterBounds(source) === null) return NO_CARD;
  return cardOfPage(nestRoot, pagePath, source, item.title, options);
}
