// A Collection block starts with a marker such as
// `<!-- nido:collection views="This week, Board" -->`.
// The next line links to the Collection. An empty or missing view list
// means all views. See collection-blocks.ts for finding blocks across a Nest.

import { posix } from "node:path";
import type { SourceRange } from "./content-contract.js";
import { viewNameProblem } from "./fields/collection-views.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import type { LinkReference } from "./link-resolution.js";
import { schemeLinkTarget } from "./link-schemes.js";
import { markdownDestinationPath, relativeLinkPath } from "./link-rewrite.js";
import type { MarkdownSourceParser, ParsedBlock } from "./markdown/markdown-parser.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { linkReferenceOf } from "./page-blocks.js";

export type CollectionBlock = {
  /** The marker, without its line end, a quote's `>`, or the spaces before and after it. */
  marker: SourceRange;
  /** The names in `views`, in order; null when the marker lists none, so every view shows. */
  views: string[] | null;
  /**
   * The link on the line right under the marker, alone on its line; null when there's none, and
   * then the block shows as written.
   */
  link: { reference: LinkReference; range: SourceRange } | null;
};

/** A view list's change: a view renamed, or one removed. */
export type BlockViewsChange = { rename: string; to: string } | { remove: string };

const MARKER = /^<!--[ \t]*nido:collection((?:[ \t]+[a-z][\w-]*="[^"]*")*)[ \t]*-->$/u;
const VIEWS = /([ \t]+)views="([^"]*)"/u;

/** The names a `views` setting lists, without the spaces around them or empty ones. */
function viewNames(written: string): string[] {
  return written
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

/** The single link a paragraph holds, with nothing but spaces around it; null otherwise. */
function onlyLink(block: ParsedBlock): CollectionBlock["link"] {
  if (block.type !== "paragraph") return null;
  const parts = (block.inline ?? []).filter(
    (part) => !(part.type === "text" && part.value.trim() === ""),
  );
  const [part] = parts;
  if (parts.length !== 1 || !part || part.type === "image") return null;
  const reference = linkReferenceOf(part);
  return reference && { reference, range: part.range };
}

/** Whether `between` is one line end, after the marker and before the next line's text. */
function isNextLine(between: string): boolean {
  const lineEnd = between.search(/\r?\n/u);
  if (lineEnd === -1) return false;
  // A quote's `>` or a list item's indent may start the next line; a blank line may not.
  const rest = between.slice(between.indexOf("\n", lineEnd) + 1);
  return !/[\r\n]/u.test(rest) && /^[ \t>]*$/u.test(rest);
}

function blocksIn(blocks: ParsedBlock[], text: string, found: CollectionBlock[]): void {
  blocks.forEach((block, index) => {
    if (block.type === "html") {
      const { start: from, end: to } = block.contentRange;
      const line = text.slice(from, to).replace(/\r?\n$/u, "");
      // An editor may leave spaces after `-->`, and a marker may be indented as a paragraph is.
      const start = from + /^[ \t]*/u.exec(line)![0].length;
      const source = text.slice(start, from + line.length).replace(/[ \t]+$/u, "");
      const match = MARKER.exec(source);
      if (match) {
        const written = VIEWS.exec(match[1]!)?.[2];
        const names = written === undefined ? [] : viewNames(written);
        const next = blocks[index + 1];
        const link =
          next && isNextLine(text.slice(start + source.length, next.range.start))
            ? onlyLink(next)
            : null;
        found.push({
          marker: { start, end: start + source.length },
          // `views=""` lists none, so it shows every view, as a marker without it does.
          views: names.length === 0 ? null : names,
          link,
        });
      }
    }
    blocksIn(block.children, text, found);
  });
}

/**
 * The collection blocks in a page's text, in order, or null when the parser fails on it. A marker
 * inside code or the frontmatter isn't one.
 */
export function collectionBlocks(
  text: string,
  parser: MarkdownSourceParser = mdastParser,
): CollectionBlock[] | null {
  if (!text.includes("nido:collection")) return [];
  let blocks: ParsedBlock[];
  try {
    blocks = parser.parse(text, frontmatterBounds(text)?.bodyStart ?? 0);
  } catch {
    return null;
  }
  const found: CollectionBlock[] = [];
  blocksIn(blocks, text, found);
  return found;
}

/** `views="…"` for the names, after checking each can name a view. */
function viewsSetting(views: readonly string[]): string {
  for (const name of views) {
    if (viewNameProblem(name) !== null) throw new RangeError(`Not a view's name: ${name}`);
  }
  return `views="${views.join(", ")}"`;
}

/**
 * Change only the marker's views attribute. Pass null to remove it and
 * show every view. An invalid view name raises a RangeError.
 */
export function withBlockViews(
  text: string,
  block: CollectionBlock,
  views: readonly string[] | null,
): string {
  const marker = text.slice(block.marker.start, block.marker.end);
  const settings = MARKER.exec(marker)?.[1];
  if (settings === undefined) throw new RangeError("The block's marker isn't in the text.");
  const changed = VIEWS.test(settings)
    ? settings.replace(VIEWS, (_, space: string) =>
        views === null ? "" : `${space}${viewsSetting(views)}`,
      )
    : views === null
      ? settings
      : ` ${viewsSetting(views)}${settings}`;
  // The settings follow the marker's name.
  const at = block.marker.start + marker.indexOf("nido:collection") + "nido:collection".length;
  return text.slice(0, at) + changed + text.slice(at + settings.length);
}

/**
 * A block's list after a view's rename or removal; null when no view is left, so the block shows
 * every view rather than none. A name already listed isn't listed twice.
 */
export function renamedInBlockViews(
  views: readonly string[],
  change: BlockViewsChange,
): string[] | null {
  const next: string[] = [];
  for (const name of views) {
    const now =
      "remove" in change
        ? name === change.remove
          ? null
          : name
        : name === change.rename
          ? change.to
          : name;
    if (now !== null && !next.includes(now)) next.push(now);
  }
  return next.length === 0 ? null : next;
}

/** Characters that would make a link's text read as something else. */
const LINK_TEXT_ESCAPE = /[\\[\]*_`<>]/gu;

/**
 * A new block's two lines, for a page in the folder `from` showing the Collection whose folder is
 * `to`: the marker, then a link to its `page.md` with its title as the text.
 */
export function collectionBlockText(block: {
  views: readonly string[] | null;
  title: string;
  /** The folder of the page the block goes in, from the Nest's top; "" for the top. */
  from: string;
  /** The Collection's folder, from the Nest's top. */
  to: string;
}): string {
  const marker =
    block.views === null
      ? "<!-- nido:collection -->"
      : `<!-- nido:collection ${viewsSetting(block.views)} -->`;
  const relative = relativeLinkPath(block.from, posix.join(block.to, "page.md"), "");
  // A folder named "Q3: Plans" would start the link as a web address does.
  const path = schemeLinkTarget(relative) === null ? relative : `./${relative}`;
  const title = block.title.replace(/\s+/gu, " ").trim().replace(LINK_TEXT_ESCAPE, "\\$&");
  return `${marker}\n[${title}](${markdownDestinationPath(path, "", false)})`;
}
