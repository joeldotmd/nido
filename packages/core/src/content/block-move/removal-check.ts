/** Check the proposed removal in memory before writing either page. */

import type { PageBlock } from "../content-contract.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { ownReading } from "../page-edit/edit-reading.js";
import { isWithin, readDocument, type StartDocument } from "../page-edit/start-document.js";

const isDefinition = ({ data }: PageBlock) =>
  data.type === "opaque" && (data.kind.type === "footnote" || data.kind.type === "link-definition");

/**
 * Count blocks by content and enclosing block types. Skip the list and quote
 * containers themselves because they can merge or disappear when empty.
 * Skip definitions because they can move elsewhere on the page.
 */
function readingsOf(
  { blocks, text }: StartDocument,
  counts: (key: string) => boolean = () => true,
): Map<string, number> {
  const found = new Map<string, number>();
  const visit = (block: PageBlock, inside: string): void => {
    const { type } = block.data;
    if (type !== "list" && type !== "quote" && !isDefinition(block) && counts(block.key)) {
      // Renumbering an item can change the indentation of its following lines.
      const own = ownReading(block, text).replace(/\\n[ \t>]*/gu, "\\n");
      const reading = `${inside}\n${own}`;
      found.set(reading, (found.get(reading) ?? 0) + 1);
    }
    const around = type === "list" ? inside : `${inside}>${type}`;
    block.children.forEach((child) => visit(child, around));
  };
  blocks.forEach((block) => visit(block, ""));
  return found;
}

/**
 * Check that only selected blocks disappeared and no new blocks appeared.
 * For example, deleting the first list item can turn the next one into part
 * of the preceding paragraph.
 */
export function removesOnly(
  before: string,
  after: string,
  moved: { document: StartDocument; blocks: PageBlock[] },
  parser: MarkdownSourceParser,
): boolean {
  const was = readingsOf(readDocument(before, parser));
  const is = readingsOf(readDocument(after, parser));
  const mayGo = readingsOf(moved.document, (key) =>
    moved.blocks.some((block) => isWithin(key, block.key)),
  );
  return [...new Set([...was.keys(), ...is.keys()])].every((reading) => {
    const gone = (was.get(reading) ?? 0) - (is.get(reading) ?? 0);
    return gone >= 0 && gone <= (mayGo.get(reading) ?? 0);
  });
}
