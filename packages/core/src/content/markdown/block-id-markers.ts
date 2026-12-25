import { isValidUuidv7 } from "../../utils/id.js";
import type { ParsedBlock, SourceRange } from "./markdown-parser.js";

const ID_MARKER = /^<!--[ \t]*nido:block-id=(\S+?)[ \t]*-->$/u;
/** One line break, then only indentation or quote markers before the block. */
const NEXT_LINE = /^\r?\n[ \t>]*$/u;

function markerId(block: ParsedBlock, source: string): string | null {
  if (block.type !== "html") return null;
  const id = ID_MARKER.exec(source.slice(block.range.start, block.range.end).trim())?.[1];
  return id && isValidUuidv7(id) ? id : null;
}

function directlyAbove(source: string, marker: ParsedBlock, block: ParsedBlock): boolean {
  return NEXT_LINE.test(source.slice(marker.range.end, block.range.start));
}

function attach(block: ParsedBlock, id: string, markerRange: SourceRange): void {
  block.idMarker = { id, range: markerRange };
  block.range = { start: markerRange.start, end: block.range.end };
}

/** Consume an ID marker only directly above its block. A blank line leaves it as HTML. */
export function attachBlockIds(blocks: ParsedBlock[], source: string): ParsedBlock[] {
  const result: ParsedBlock[] = [];
  for (const block of blocks) {
    const previous = result[result.length - 1];
    const id = previous && markerId(previous, source);
    if (
      id &&
      previous &&
      markerId(block, source) === null &&
      directlyAbove(source, previous, block)
    ) {
      result.pop();
      attach(block, id, previous.range);
    }
    result.push(block);
  }
  return result;
}

/**
 * The parser attaches a later item's marker to the previous item. Move it to the intended item.
 */
export function attachListItemIds(items: ParsedBlock[], source: string): void {
  for (let index = 1; index < items.length; index++) {
    const previous = items[index - 1]!;
    const marker = previous.children[previous.children.length - 1];
    const id = marker && markerId(marker, source);
    const item = items[index]!;
    if (!id || !marker || !directlyAbove(source, marker, item)) continue;
    previous.children.pop();
    const last = previous.children[previous.children.length - 1];
    const end = last ? last.range.end : previous.contentRange.start;
    previous.range = { start: previous.range.start, end };
    previous.contentRange = { start: previous.contentRange.start, end };
    attach(item, id, marker.range);
  }
}
