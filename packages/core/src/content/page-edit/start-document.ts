/** The Page's text as read at the start of a save: its blocks, by key. */

import type { PageBlock } from "../content-contract.js";
import { frontmatterBounds } from "../frontmatter-bounds.js";
import type { MarkdownSourceParser, ParsedBlock } from "../markdown/markdown-parser.js";
import { pageBlocks } from "../page-blocks.js";
import { readTableSource, type TableSource } from "../tables/table-source.js";
import { wikiTableSource } from "../tables/wiki-table-source.js";

export type StartDocument = {
  text: string;
  bodyStart: number;
  blocks: PageBlock[];
  byKey: Map<string, PageBlock>;
  /** A table block's text taken apart, or null when it can't be. */
  tableParts: (block: PageBlock) => TableSource | null;
};

export function readDocument(text: string, parser: MarkdownSourceParser): StartDocument {
  const bodyStart = frontmatterBounds(text)?.bodyStart ?? 0;
  const parsed = parser.parse(text, bodyStart);
  const blocks = pageBlocks(parsed, {
    source: text,
    byteOffset: (offset) => offset,
    // Where links go doesn't matter for writing.
    linkTarget: () => ({ kind: "external", href: "" }),
  });
  const byKey = new Map<string, PageBlock>();
  const index = (block: PageBlock): void => {
    byKey.set(block.key, block);
    block.children.forEach(index);
  };
  blocks.forEach(index);
  // The parser's tables by where their text starts, which a Page block's content range keeps.
  const tables = new Map<number, ParsedBlock>();
  const findTables = (block: ParsedBlock): void => {
    if (block.type === "table") tables.set(block.contentRange.start, block);
    block.children.forEach(findTables);
  };
  parsed.forEach(findTables);
  const tableParts = (block: PageBlock) => {
    const table = tables.get(block.contentRange.start);
    if (block.data.type !== "table" || !table) return null;
    return table.attributes.syntax === "wiki"
      ? wikiTableSource(text, table)
      : readTableSource(text, table);
  };
  return { text, bodyStart, blocks, byKey, tableParts };
}

export function childrenOf(document: StartDocument, parent: string | null): PageBlock[] {
  return parent === null ? document.blocks : (document.byKey.get(parent)?.children ?? []);
}

/** Whether `key` is `root` or a block inside it. */
export function isWithin(key: string, root: string): boolean {
  return key === root || key.startsWith(`${root}.`);
}
