import type { Paragraph, RootContent, TableCell } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { attachBlockIds, attachListItemIds } from "./block-id-markers.js";
import { autolinkPositions } from "./mdast-autolink-positions.js";
import type {
  MarkdownSourceParser,
  ParsedBlock,
  ParsedBlockType,
  ParsedInline,
  SourceRange,
} from "./markdown-parser.js";
import { calloutFrom } from "./mdast-callouts.js";
import { inlineFrom } from "./mdast-inline.js";
import { lineEnd, rangeOf, spanOf } from "./mdast-positions.js";
import { nidoSyntax, nidoSyntaxFromMarkdown, type WikiTable } from "./nido-syntax.js";
import { maskWikiLinkBars, unmaskWikiLinkBars } from "./wiki-link-bars.js";
import { wikiTableParts, type WikiTableCell, type WikiTableRow } from "./wiki-table.js";

const CODE_FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/u;
/** A closing fence, after any quote markers. */
const CODE_FENCE_CLOSE = /^[ \t>]*(`{3,}|~{3,})[ \t]*\r?$/u;

type Context = { source: string };

function block(
  type: ParsedBlockType,
  range: SourceRange,
  fields: Partial<Omit<ParsedBlock, "type" | "range">> = {},
): ParsedBlock {
  return {
    type,
    range,
    contentRange: range,
    idMarker: null,
    attributes: {},
    inline: null,
    value: null,
    children: [],
    issue: null,
    ...fields,
  };
}

/** The text between a fence's opening line and its closing line, or to its end when unclosed. */
function fencedContent(source: string, range: SourceRange, closed: boolean): SourceRange {
  const firstEnd = lineEnd(source, range.start, range.end);
  const start = Math.min(firstEnd + 1, range.end);
  if (!closed) return { start, end: range.end };
  const lastStart = source.lastIndexOf("\n", range.end - 1) + 1;
  if (lastStart <= range.start) return { start, end: start };
  const beforeBreak = source[lastStart - 2] === "\r" ? lastStart - 2 : lastStart - 1;
  return { start, end: Math.max(start, beforeBreak) };
}

/** Trim the final line ending to match other block ranges. */
function unclosedFence(source: string, range: SourceRange): SourceRange {
  const lineEnding = source.endsWith("\r\n", range.end)
    ? 2
    : source.endsWith("\n", range.end)
      ? 1
      : 0;
  return { start: range.start, end: range.end - lineEnding };
}

/**
 * mdast doesn't say whether a fence was closed. The last line counts as the closing fence only
 * when it's a run of the opening fence's character, at least as long.
 */
function codeRanges(
  source: string,
  range: SourceRange,
): Pick<ParsedBlock, "range" | "contentRange"> {
  const opening = CODE_FENCE_OPEN.exec(source.slice(range.start, range.end))?.[1];
  if (!opening) return { range, contentRange: range };
  const lastLineStart = source.lastIndexOf("\n", range.end - 1) + 1;
  const closing =
    lastLineStart > range.start
      ? CODE_FENCE_CLOSE.exec(source.slice(lastLineStart, range.end))?.[1]
      : undefined;
  const closed =
    closing !== undefined && closing[0] === opening[0] && closing.length >= opening.length;
  const fence = closed ? range : unclosedFence(source, range);
  return { range: fence, contentRange: fencedContent(source, fence, closed) };
}

function childrenOf(nodes: RootContent[], context: Context): ParsedBlock[] {
  return attachBlockIds(
    nodes.map((node) => blockFrom(node, context)),
    context.source,
  );
}

function containerBlock(
  type: ParsedBlockType,
  range: SourceRange,
  children: ParsedBlock[],
  fields: Partial<ParsedBlock> = {},
): ParsedBlock {
  return block(type, range, {
    contentRange: spanOf(
      children.map((child) => child.range),
      { start: range.end, end: range.end },
    ),
    children,
    ...fields,
  });
}

function cellFrom(
  cell: TableCell,
  align: string | null | undefined,
  context: Context,
): ParsedBlock {
  const range = rangeOf(cell);
  const inline = inlineFrom(cell.children, context.source);
  return block("table-cell", range, {
    contentRange: spanOf(
      inline.map((item) => item.range),
      { start: range.end, end: range.end },
    ),
    attributes: align ? { align } : {},
    inline,
  });
}

function paragraphLike(
  type: "paragraph" | "heading",
  node: Paragraph | Extract<RootContent, { type: "heading" }>,
  context: Context,
  range: SourceRange,
): ParsedBlock {
  const inline = inlineFrom(node.children, context.source);
  return block(type, range, {
    contentRange: spanOf(
      inline.map((item) => item.range),
      { start: range.end, end: range.end },
    ),
    attributes: node.type === "heading" ? { depth: node.depth } : {},
    inline,
  });
}

function blockFrom(node: RootContent, context: Context): ParsedBlock {
  const range = rangeOf(node);
  const { source } = context;
  switch (node.type) {
    case "paragraph":
    case "heading":
      return paragraphLike(node.type, node, context, range);
    case "thematicBreak":
      return block("thematic-break", range);
    case "code": {
      const attributes: ParsedBlock["attributes"] = {};
      if (node.lang) attributes.lang = node.lang;
      if (node.meta) attributes.meta = node.meta;
      const ranges = codeRanges(source, range);
      return block("code", ranges.range, {
        contentRange: ranges.contentRange,
        attributes,
        value: node.value,
      });
    }
    case "list": {
      const items = node.children.map((item) => blockFrom(item, context));
      attachListItemIds(items, source);
      const attributes: ParsedBlock["attributes"] = { ordered: node.ordered === true };
      if (node.ordered) attributes.start = node.start ?? 1;
      return containerBlock("list", range, items, { attributes });
    }
    case "listItem": {
      const checked = typeof node.checked === "boolean";
      return containerBlock(
        checked ? "task-item" : "list-item",
        range,
        childrenOf(node.children, context),
        { attributes: checked ? { checked: node.checked === true } : {} },
      );
    }
    case "blockquote": {
      const children = childrenOf(node.children, context);
      const callout = calloutFrom(source, range, children);
      if (!callout) return containerBlock("quote", range, children);
      return containerBlock("callout", range, callout.children, {
        attributes: { kind: callout.kind },
        inline: callout.title,
      });
    }
    case "table": {
      const rows = node.children.map((row) => {
        const cells = row.children.map((cell, index) =>
          cellFrom(cell, node.align?.[index], context),
        );
        return containerBlock("table-row", rangeOf(row), cells);
      });
      return block("table", range, { children: rows });
    }
    case "html":
      return block("html", range);
    case "wikiTable":
      return wikiTableFrom(node, range);
    case "colonFence": {
      const fence = node.closed ? range : unclosedFence(source, range);
      return block("colon-fence", fence, {
        contentRange: fencedContent(source, fence, node.closed),
        attributes: { name: node.name, options: node.options, colons: node.colons },
        children: childrenOf(node.children, context),
        issue: node.closed
          ? null
          : { code: "malformed-fence", message: `The {${node.name}} block has no closing line` },
      });
    }
    case "footnoteDefinition":
      return containerBlock("footnote-definition", range, childrenOf(node.children, context), {
        attributes: { label: node.label ?? node.identifier },
      });
    default:
      return block("unknown", range);
  }
}

/** Markdown read into a tree, a wiki link's `|` kept in its table cell (`wiki-link-bars.ts`). */
function parseTree(blanked: string) {
  const text = maskWikiLinkBars(blanked);
  const autolinks = autolinkPositions(text);
  const root = fromMarkdown(text, {
    extensions: [gfm(), nidoSyntax()],
    mdastExtensions: [
      autolinks.before,
      gfmFromMarkdown(),
      nidoSyntaxFromMarkdown(),
      autolinks.after,
    ],
  });
  if (text !== blanked) unmaskWikiLinkBars(root);
  return root;
}

/**
 * Blank frontmatter without shifting offsets so its syntax can't start a block that extends into
 * the body.
 */
export const mdastParser: MarkdownSourceParser = {
  parse(source, bodyStart) {
    // Without the `u` flag each UTF-16 unit is replaced, so the length stays the same.
    const blanked = source.slice(0, bodyStart).replace(/[^\r\n]/g, " ") + source.slice(bodyStart);
    return childrenOf(parseTree(blanked).children, { source });
  },
};

/** Adds `by` to every range in a parsed inline tree, in place. */
function shiftRanges(tree: object, by: number): void {
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value !== "object" || value === null) continue;
    if (
      (key === "range" || key.endsWith("Range")) &&
      "start" in value &&
      "end" in value &&
      typeof value.start === "number" &&
      typeof value.end === "number"
    ) {
      Reflect.set(tree, key, { start: value.start + by, end: value.end + by });
    } else {
      shiftRanges(value, by);
    }
  }
}

/** Parse only a single paragraph as inline content. Keep block syntax such as `- a` literal. */
function cellInline(text: string, start: number): ParsedInline[] {
  if (text === "") return [];
  if (PLAIN_CELL.test(text)) {
    return [{ type: "text", value: text, range: { start, end: start + text.length } }];
  }
  let read = cellReadings.get(text);
  if (read === undefined) {
    const [only, ...more] = parseTree(text).children;
    read =
      more.length === 0 && only?.type === "paragraph"
        ? inlineFrom(only.children, text)
        : [{ type: "text", value: text, range: { start: 0, end: text.length } }];
    if (cellReadings.size >= CELL_READINGS_KEPT) cellReadings.clear();
    cellReadings.set(text, read);
  }
  const inline = structuredClone(read);
  shiftRanges(inline, start);
  return inline;
}

/** Skip parsing cells that can't contain Markdown. Numeric tables have many of them. */
const PLAIN_CELL = /^[\p{L}\p{N} ,%()'"/;?]+$/u;

/**
 * Cache repeated wiki cells at offset zero so each occurrence can reuse the parse at its own
 * position.
 */
const cellReadings = new Map<string, ParsedInline[]>();
const CELL_READINGS_KEPT = 5000;

/**
 * Reads an old wiki table as a table. Its first row is the header only when every line of it
 * starts with `!`; otherwise the header row is empty. `text center=1` centers every column. The
 * first edit rewrites it as a Markdown table (`tables/wiki-table-source.ts`).
 */
function wikiTableFrom(node: WikiTable, range: SourceRange): ParsedBlock {
  const { rows, centered } = wikiTableParts(node.lines);
  const columns = Math.max(1, ...rows.map((row) => row.cells.length));
  const cellBlock = (cell: WikiTableCell, align: boolean) =>
    block(
      "table-cell",
      { start: cell.start, end: cell.end },
      {
        attributes: align && centered ? { align: "center" } : {},
        inline: cellInline(cell.text, cell.start),
      },
    );
  const rowBlock = (row: WikiTableRow, isHeader: boolean) =>
    containerBlock(
      "table-row",
      { start: row.start, end: row.end },
      row.cells.map((cell) => cellBlock(cell, isHeader)),
    );
  const [first, ...others] = rows;
  const opening = node.lines[0]!;
  const at = opening.start + opening.text.length;
  const emptyHeader: WikiTableRow = {
    cells: Array.from({ length: columns }, () => ({ text: "", start: at, end: at })),
    header: true,
    start: at,
    end: at,
  };
  const header = first?.header ? first : emptyHeader;
  const body = first?.header ? others : rows;
  return block("table", range, {
    attributes: { syntax: "wiki" },
    children: [rowBlock(header, true), ...body.map((row) => rowBlock(row, false))],
  });
}
