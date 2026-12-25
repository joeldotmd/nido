import { frontmatterBounds } from "../frontmatter-bounds.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import type { ParsedBlock, ParsedBlockType, SourceRange } from "../markdown/markdown-parser.js";
import { bodyBlocks } from "../page-blocks.js";
import { tableContentText } from "../tables/table-source.js";
import { textWithoutContainers } from "../container-text.js";

/**
 * The smallest part of a Page the lining up compares. Lists and quotes aren't pieces, but their
 * contents are. A list item's own text and a callout's or named block's first line are pieces
 * apart from the blocks inside them.
 */
export type PagePiece = {
  /** The block's type. A list item's own text has the item's type. */
  kind: ParsedBlockType;
  /** The piece's text by the "same text" rule (`pieceText`). */
  text: string;
  /** Where the piece is in its own text, with its block-ID comment. Frontmatter is never a piece. */
  range: SourceRange;
  /**
   * The index of the list item, callout or named block piece the piece sits in, or null when it's
   * in none.
   */
  parent: number | null;
  /** The index of the first piece of the list the piece sits in, or null when it's in no list. */
  list: number | null;
  /** The lists and quotes the piece sits in, outermost first. */
  containers: ("list" | "quote")[];
};

/** After a block-ID comment: the line break, then the containers' indent and quote marks. */
const AFTER_ID_MARKER = /^\r?\n[ \t>]*/u;
const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/u;
/** Kinds whose line starts don't matter: Markdown drops a continuation line's leading spaces. */
const FLOWING_KINDS = new Set<ParsedBlockType>(["paragraph", "heading", "list-item", "task-item"]);

/**
 * The "same text" rule: two pieces are the same when their kind and this text match. It leaves out
 * container indent and quote marks, list numbering and table padding, so moving, renumbering or
 * lining up isn't a change. Leading spaces in paragraphs, headings and list items don't count. A
 * table's alignment does. `range` must start after any block-ID comment.
 */
export function pieceText(kind: ParsedBlockType, source: string, range: SourceRange): string {
  let text = textWithoutContainers(source, range);
  if (kind === "list-item" || kind === "task-item") {
    text = text.replace(LIST_MARKER, "- ").trimEnd();
  }
  if (FLOWING_KINDS.has(kind)) text = text.replace(/\n[ \t]+/gu, "\n");
  // A table lined up again, by Nido or elsewhere, says the same.
  if (kind === "table") text = tableContentText(text);
  return text;
}

/** Where a block's own text starts, after its block-ID comment. */
function textStart(source: string, block: ParsedBlock): number {
  if (!block.idMarker) return block.range.start;
  const end = block.idMarker.range.end;
  return end + (AFTER_ID_MARKER.exec(source.slice(end, block.range.end))?.[0].length ?? 0);
}

type Place = Pick<PagePiece, "parent" | "list" | "containers">;

/** Lists the pieces of a Page's text, in the order they appear. Frontmatter isn't one. */
export function pagePieces(source: string): PagePiece[] {
  const pieces: PagePiece[] = [];
  const add = (block: ParsedBlock, range: SourceRange, place: Place) => {
    const from = textStart(source, block);
    pieces.push({
      kind: block.type,
      text: pieceText(block.type, source, { start: from, end: range.end }),
      range,
      ...place,
    });
  };
  const visit = (blocks: ParsedBlock[], place: Place) => {
    for (const block of blocks) {
      if (block.type === "quote") {
        visit(block.children, { ...place, containers: [...place.containers, "quote"] });
      } else if (block.type === "list") {
        const inList: Place = {
          parent: place.parent,
          list: pieces.length,
          containers: [...place.containers, "list"],
        };
        for (const item of block.children) visitItem(item, inList);
      } else {
        const body = bodyBlocks(block, source);
        if (body === null) add(block, block.range, place);
        else visitWithBody(block, body, place);
      }
    }
  };
  // A callout's or named block's own piece is its first line, with a fence's option lines. Its
  // body blocks are pieces of their own, and a callout's count as inside a quote.
  const visitWithBody = (block: ParsedBlock, body: ParsedBlock[], place: Place) => {
    const from = textStart(source, block);
    const lineBreak = source.indexOf("\n", from);
    const firstLineEnd =
      lineBreak === -1 || lineBreak > block.range.end
        ? block.range.end
        : source[lineBreak - 1] === "\r"
          ? lineBreak - 1
          : lineBreak;
    const options = block.children.filter((child) => !body.includes(child));
    const end = Math.max(firstLineEnd, ...options.map((child) => child.range.end));
    const index = pieces.length;
    add(block, { start: block.range.start, end }, place);
    const containers: Place["containers"] =
      block.type === "callout" ? [...place.containers, "quote"] : place.containers;
    visit(body, { ...place, parent: index, containers });
  };
  // Without a leading paragraph, only the marker belongs to the item's own text.
  const visitItem = (item: ParsedBlock, place: Place) => {
    const [first, ...rest] = item.children;
    const ownsFirst = first?.type === "paragraph";
    const from = textStart(source, item);
    const markerLineEnd = source.indexOf("\n", from);
    const limit = first?.range.start ?? item.range.end;
    const end = ownsFirst
      ? first.range.end
      : markerLineEnd === -1 || markerLineEnd > limit
        ? limit
        : markerLineEnd;
    const index = pieces.length;
    add(item, { start: item.range.start, end }, place);
    visit(ownsFirst ? rest : item.children, { ...place, parent: index });
  };

  const bodyStart = frontmatterBounds(source)?.bodyStart ?? 0;
  visit(mdastParser.parse(source, bodyStart), { parent: null, list: null, containers: [] });
  return pieces;
}
