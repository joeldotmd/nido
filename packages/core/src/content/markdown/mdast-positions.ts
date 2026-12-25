import type { Node } from "mdast";
import type { SourceRange } from "./markdown-parser.js";

/** A node's UTF-16 offsets. Parsed nodes always have them. */
export function rangeOf(node: Node): SourceRange {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) {
    throw new Error(`Markdown ${node.type} node has no source position`);
  }
  return { start, end };
}

/** From the first range's start to the last range's end, or `fallback` when there are none. */
export function spanOf(ranges: SourceRange[], fallback: SourceRange): SourceRange {
  const first = ranges[0];
  const last = ranges[ranges.length - 1];
  return first && last ? { start: first.start, end: last.end } : fallback;
}

/** Where the line starting at `from` ends, before its `\n`, but no later than `limit`. */
export function lineEnd(source: string, from: number, limit: number): number {
  const index = source.indexOf("\n", from);
  return index === -1 || index >= limit ? limit : index;
}
