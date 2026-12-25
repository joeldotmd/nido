/**
 * Web reads pasted Markdown with this, as `@nido/core/markdown-reader`. Nothing it imports may
 * read a file, and `markdown-reader.test.ts` checks that.
 */

import { mdastParser } from "./markdown/mdast-parser.js";
import type { ParsedBlock } from "./markdown/markdown-parser.js";

export type {
  ParsedBlock,
  ParsedBlockType,
  ParsedInline,
  SourceRange,
} from "./markdown/markdown-parser.js";
export { schemeLinkTarget } from "./link-schemes.js";

/**
 * Parses Page body syntax with offsets relative to `text`. A leading `---` is a divider because
 * there's no frontmatter.
 */
export function readMarkdownBlocks(text: string): ParsedBlock[] {
  return mdastParser.parse(text, 0);
}
