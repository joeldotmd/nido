/** Keep parser library types out of the document model so the parser can change independently. */

import type { SourceRange } from "../content-contract.js";

export type { SourceRange };

export type ParsedBlockType =
  | "heading"
  | "paragraph"
  | "list"
  | "list-item"
  | "task-item"
  | "quote"
  | "callout"
  | "code"
  | "table"
  | "table-row"
  | "table-cell"
  | "thematic-break"
  | "html"
  | "colon-fence"
  | "footnote-definition"
  | "unknown";

export type ParsedBlock = {
  type: ParsedBlockType;
  /** Includes the block-ID comment line when one is attached. */
  range: SourceRange;
  /** Without markers, fences and the ID comment. */
  contentRange: SourceRange;
  /** From a `<!-- nido:block-id=<UUIDv7> -->` comment on the line right above the block. */
  idMarker: { id: string; range: SourceRange } | null;
  /**
   * Heading `depth`; list `ordered` and `start`; task `checked`; cell `align`; code `lang` and
   * `meta`; callout `kind`; colon fence `name`, `options` and `colons`.
   */
  attributes: Record<string, string | number | boolean>;
  /** For headings, paragraphs and table cells, and a callout's title. */
  inline: ParsedInline[] | null;
  /** A code block's text, without its fences, indentation or quote markers. */
  value: string | null;
  children: ParsedBlock[];
  issue: { code: "malformed-fence"; message: string } | null;
};

/**
 * `targetRange` covers the target as written: a wiki link's target with its heading but without
 * the label, and a link's destination without its `<>`. It's null when no destination is written,
 * as in an autolink.
 */
export type ParsedInline =
  | { type: "text"; value: string; range: SourceRange }
  | {
      type: "emphasis" | "strong" | "strike" | "underline";
      children: ParsedInline[];
      range: SourceRange;
    }
  | { type: "code"; value: string; range: SourceRange }
  | {
      type: "link";
      href: string;
      title: string | null;
      children: ParsedInline[];
      range: SourceRange;
      targetRange: SourceRange | null;
    }
  | {
      type: "wiki-link";
      target: string;
      label: string | null;
      range: SourceRange;
      targetRange: SourceRange;
    }
  | { type: "image"; src: string; alt: string; range: SourceRange; targetRange: SourceRange | null }
  | { type: "break"; range: SourceRange }
  | { type: "html"; value: string; range: SourceRange };

export interface MarkdownSourceParser {
  /** Parses the whole file; blocks start at `bodyStart`, after any frontmatter. */
  parse(source: string, bodyStart: number): ParsedBlock[];
}
