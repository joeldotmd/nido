import GithubSlugger from "github-slugger";
import type {
  BlockData,
  HeadingDepth,
  LinkTarget,
  ListMarker,
  OpaqueReason,
  PageBlock,
  PageInline,
  SourceKind,
  TableAlign,
} from "./content-contract.js";
import { pastContainers, textWithoutContainers } from "./container-text.js";
import { nidoTitleId, type LinkReference } from "./link-reference.js";
import type { ParsedBlock, ParsedInline } from "./markdown/markdown-parser.js";
import { columnCount, tableLock } from "./tables/table-source.js";

export type PageBlocksContext = {
  source: string;
  /** The UTF-8 byte offset of a UTF-16 offset into `source`. */
  byteOffset: (offset: number) => number;
  /** The target of a link `linkReferences` found. */
  linkTarget: (link: LinkReference) => LinkTarget;
};

type Context = PageBlocksContext & { slugger: GithubSlugger };

const HEADING_DEPTHS: HeadingDepth[] = [1, 2, 3, 4, 5, 6];
const TABLE_ALIGNS: TableAlign[] = ["left", "center", "right"];

/** Blocks shown as their source, so links inside them aren't resolved. */
const OPAQUE_TYPES = new Set<ParsedBlock["type"]>(["html", "footnote-definition", "unknown"]);

/** Whether the block shows as its source: an opaque type, a raw-body fence, or a fence left open. */
function isOpaque(block: ParsedBlock): boolean {
  if (OPAQUE_TYPES.has(block.type)) return true;
  if (block.type !== "colon-fence") return false;
  return (
    block.issue !== null ||
    RAW_BODY_FENCES.has((stringAttribute(block, "name") ?? "").toLowerCase())
  );
}

/** What a link, image or wiki link writes, for resolving; null for other inline content. */
export function linkReferenceOf(item: ParsedInline): LinkReference | null {
  if (item.type === "link") return { kind: "markdown", href: item.href, title: item.title };
  if (item.type === "image") return { kind: "markdown", href: item.src, title: null };
  if (item.type === "wiki-link") return { kind: "wiki", target: item.target };
  return null;
}

export type ParsedLink = Extract<ParsedInline, { type: "link" | "image" | "wiki-link" }>;

/**
 * Visit inline content in source order, skipping opaque blocks. Pass the original Markdown as
 * `source`.
 */
export function eachInline(
  blocks: ParsedBlock[],
  source: string,
  visit: (item: ParsedInline) => void,
): void {
  const visitInline = (items: ParsedInline[]) => {
    for (const item of items) {
      visit(item);
      if ("children" in item) visitInline(item.children);
    }
  };
  for (const block of blocks) {
    if (isOpaque(block)) continue;
    visitInline(block.inline ?? []);
    eachInline(shownChildren(block, source), source, visit);
  }
}

/** Return links, images, and wiki links in source order. */
export function parsedLinks(blocks: ParsedBlock[], source: string): ParsedLink[] {
  const links: ParsedLink[] = [];
  eachInline(blocks, source, (item) => {
    if (item.type === "link" || item.type === "image" || item.type === "wiki-link")
      links.push(item);
  });
  return links;
}

/** What each of `parsedLinks` writes, for resolving. */
export function linkReferences(blocks: ParsedBlock[], source: string): LinkReference[] {
  return parsedLinks(blocks, source).map((item) => linkReferenceOf(item)!);
}

function pageInlines(items: ParsedInline[], context: Context): PageInline[] {
  return items.map((item): PageInline => {
    switch (item.type) {
      case "emphasis":
      case "strong":
      case "strike":
      case "underline":
        return { ...item, children: pageInlines(item.children, context) };
      case "link": {
        // Where the target is written is for editing the file; a Page document gives its target.
        const { targetRange: _, ...link } = item;
        return {
          ...link,
          title: nidoTitleId(item.title) === null ? item.title : null,
          rawTitle: item.title ?? null,
          link: context.linkTarget(linkReferenceOf(item)!),
          children: pageInlines(item.children, context),
        };
      }
      case "image":
      case "wiki-link": {
        const { targetRange: _, ...link } = item;
        return { ...link, link: context.linkTarget(linkReferenceOf(item)!) };
      }
      default:
        return item;
    }
  });
}

/** `<br>`, `<br/>` or `<br />`, in any letter case. */
const LINE_BREAK_TAG = /^<br[ \t]*\/?>$/iu;

/**
 * A table cell's inline content. A table cell has no line break of its own in Markdown, so a
 * `<br>` there is read as one; in code it stays code, and elsewhere in a Page it stays HTML.
 */
function cellInlines(items: PageInline[]): PageInline[] {
  return items.map((item): PageInline => {
    if (item.type === "html" && LINE_BREAK_TAG.test(item.value)) {
      return { type: "break", range: item.range };
    }
    return "children" in item ? { ...item, children: cellInlines(item.children) } : item;
  });
}

/** A heading's text as GitHub reads it for its anchor. */
function plainText(items: ParsedInline[]): string {
  return items
    .map((item) => {
      switch (item.type) {
        case "text":
        case "code":
          return item.value;
        case "wiki-link":
          return item.label ?? item.target;
        case "image":
          return item.alt;
        case "break":
        case "html":
          return "";
        default:
          return plainText(item.children);
      }
    })
    .join("");
}

/** The words the page shows for `items`: no pictures, no HTML, and a space for a line break. */
function inlineWords(items: ParsedInline[]): string {
  return items
    .map((item) => {
      switch (item.type) {
        case "text":
        case "code":
          return item.value;
        case "wiki-link":
          return item.label ?? item.target;
        case "break":
          return " ";
        case "html":
          return LINE_BREAK_TAG.test(item.value) ? " " : "";
        case "image":
          return "";
        default:
          return inlineWords(item.children);
      }
    })
    .join("");
}

const onOneLine = (text: string) => text.replace(/\s+/gu, " ").trim();

/**
 * Return up to `limit` characters on one line. Skip code blocks, HTML, image descriptions and an
 * opening heading that repeats `title`. Keep inline code.
 */
export function firstWords(
  blocks: ParsedBlock[],
  source: string,
  title: string,
  limit: number,
): string {
  const words: string[] = [];
  let length = 0;
  const add = (text: string) => {
    const line = onOneLine(text);
    if (line === "") return;
    words.push(line);
    length += [...line].length + 1;
  };
  const visit = (block: ParsedBlock) => {
    if (length > limit || isOpaque(block)) return;
    if (block.type === "colon-fence") {
      const name = stringAttribute(block, "name") ?? "";
      if (CALLOUT_KINDS.has(name.toLowerCase())) add(stringAttribute(block, "options") ?? "");
    }
    add(inlineWords(block.inline ?? []));
    const children = shownChildren(block, source);
    // The parser reads an empty task's box as its text.
    (emptyTaskBox(block, source) === null ? children : children.slice(1)).forEach(visit);
  };
  const [first, ...rest] = blocks;
  const repeats =
    first?.type === "heading" && onOneLine(inlineWords(first.inline ?? [])) === onOneLine(title);
  (repeats ? rest : blocks).forEach(visit);
  return [...words.join(" ")].slice(0, limit).join("").trimEnd();
}

/** Where the block's own source starts: after its ID comment line, if it has one. */
function sourceStart(block: ParsedBlock, source: string): number {
  return block.idMarker ? source.indexOf("\n", block.idMarker.range.end) + 1 : block.range.start;
}

/** Where a block shown as its source starts: past its ID comment line and the containers' marks. */
function opaqueStart(block: ParsedBlock, source: string): number {
  return block.idMarker ? pastContainers(source, sourceStart(block, source)) : block.range.start;
}

/** The block's source without its ID comment line. */
function opaqueSource(block: ParsedBlock, source: string): string {
  return source.slice(opaqueStart(block, source), block.range.end);
}

/** The marker of a list's first item, after its indent and quote marks. */
function listMarker(list: ParsedBlock, source: string): ListMarker {
  const first = list.children[0] ?? list;
  const line = source.slice(sourceStart(first, source)).replace(/^[ \t>]*/u, "");
  const marker = /^(?:\d{1,9}([.)])|([-*+]))/u.exec(line);
  return LIST_MARKERS.find((value) => value === (marker?.[1] ?? marker?.[2])) ?? "-";
}

const LIST_MARKERS: ListMarker[] = ["-", "*", "+", ".", ")"];

/** GitHub's callout kinds: a colon fence with one of these names is a callout. */
const CALLOUT_KINDS = new Set(["note", "tip", "important", "warning", "caution"]);

/**
 * Whether a colon fence with this name reads as something other than a named block with a Markdown
 * body: a callout, or its source when its body is code or data. Letters' case doesn't matter.
 */
export function readsAsOtherThanNamedBlock(name: string): boolean {
  const lower = name.toLowerCase();
  return CALLOUT_KINDS.has(lower) || RAW_BODY_FENCES.has(lower);
}

/**
 * MyST directives whose body is code or data, not Markdown. Parsed as Markdown, their lines would
 * be joined and reflowed, so they show as their source.
 */
const RAW_BODY_FENCES = new Set([
  "code",
  "code-block",
  "code-cell",
  "sourcecode",
  "math",
  "mermaid",
  "csv-table",
  "raw",
  "eval-rst",
  "toctree",
  "include",
  "literalinclude",
  "graphviz",
  "plantuml",
  "bibliography",
]);

/** A line without up to `column` spaces or tabs at its start, as the tokenizer strips them. */
function withoutIndent(line: string, column: number): string {
  let index = 0;
  while (index < column && (line[index] === " " || line[index] === "\t")) index++;
  return line.slice(index);
}

const FIELD_OPTION = /^:[\w-]+:/u;
// A YAML key's colon is followed by a space or the line's end, so a URL or a time isn't one.
const YAML_KEY = /^(?:[\w-]+|"[^"]*"|'[^']*'):(?=[ \t]|$)/u;
const YAML_LINE = /^(?:(?:[\w-]+|"[^"]*"|'[^']*'):(?=[ \t]|$)|- |#|[ \t]+\S)/u;
const YAML_FENCE = /^---[ \t]*$/u;

/** Whether text right after a fence's first line would read as its option lines. */
export function readsAsOptions(body: string): boolean {
  return optionsLength(body, 0) > 0;
}

/** The lines of `body` that would read as a fence's option lines, with their line breaks; "" for none. */
export function optionsText(body: string): string {
  return body.slice(0, optionsLength(body, 0));
}

/**
 * How many characters of a fence's body are MyST options, as MyST reads them: `:key: value`
 * lines, or a `---` block of YAML that starts with a key (then fields, list items, comments and
 * indented values) with no blank line in it. Each line may start up to the fence's own column, as
 * the tokenizer strips that much, so an indented code block is never taken for options; inside a
 * quote, where each line starts with `>`, they stay part of the content. A plain scan, line by
 * line, with no backtracking.
 */
function optionsLength(body: string, column: number): number {
  const lines = body.split("\n");
  const at = (index: number) => withoutIndent(lines[index]!.replace(/\r$/u, ""), column);
  // The characters up to and including line `index`, with its line break if it has one.
  const lengthThrough = (index: number) =>
    Math.min(body.length, lines.slice(0, index + 1).join("\n").length + 1);
  if (YAML_FENCE.test(at(0))) {
    // Options are a mapping, so the block starts with a key; a list or a heading between two
    // rules is content.
    if (lines.length < 2 || !YAML_KEY.test(at(1))) return 0;
    for (let index = 1; index < lines.length; index++) {
      const line = at(index);
      if (YAML_FENCE.test(line)) return lengthThrough(index);
      if (!YAML_LINE.test(line)) return 0;
    }
    return 0;
  }
  let last = -1;
  while (last + 1 < lines.length && FIELD_OPTION.test(at(last + 1))) last++;
  return last < 0 ? 0 : lengthThrough(last);
}

/** How far into its opening line a fence's `:::` starts, a list marker or quote included. */
function fenceColumn(block: ParsedBlock, source: string): number {
  // The opening line is the one before the body; an ID comment line above it doesn't count.
  const lineEnd = block.contentRange.start - 1;
  const lineStart = source.lastIndexOf("\n", lineEnd - 1) + 1;
  return Math.max(0, source.slice(lineStart, lineEnd).indexOf(":::"));
}

/**
 * A fence's children without the ones that are its MyST options, which configure the block and
 * aren't content. Option lines run straight into the text, with no blank line after them, stay
 * as written: cutting a block apart would leave its ranges pointing at the wrong source.
 */
function fenceContent(block: ParsedBlock, source: string): ParsedBlock[] {
  const { start, end } = block.contentRange;
  const length = optionsLength(source.slice(start, end), fenceColumn(block, source));
  if (length === 0) return block.children;
  return block.children.filter((child) => child.range.end > start + length);
}

/**
 * The blocks a callout or a named block shows as its body, as the Page document gives them: a
 * fence's without its options. Null for any other block, and for a fence shown as its source.
 */
export function bodyBlocks(block: ParsedBlock, source: string): ParsedBlock[] | null {
  if (block.type === "callout") return block.children;
  if (block.type !== "colon-fence" || block.issue !== null || isOpaque(block)) return null;
  return fenceContent(block, source);
}

/** The blocks a block shows as its children: a fence's without its options, else its own. */
function shownChildren(block: ParsedBlock, source: string): ParsedBlock[] {
  return block.type === "colon-fence" ? fenceContent(block, source) : block.children;
}

/**
 * A closed colon fence: a callout when its name is a callout kind (`:::{note} Title`, the
 * argument as its title), its source when its body isn't Markdown, otherwise a `colon-fence`
 * block with its name and argument. An argument is plain text, as MyST reads it for most
 * directives.
 */
function colonFenceData(
  block: ParsedBlock,
  context: Context,
): { data: BlockData; children: ParsedBlock[] } {
  if (block.issue !== null) {
    return { data: opaqueData(block, "malformed-fence", context), children: [] };
  }
  if (isOpaque(block)) {
    return { data: opaqueData(block, "unsupported-syntax", context), children: [] };
  }
  const name = stringAttribute(block, "name") ?? "";
  const argument = stringAttribute(block, "options") || null;
  const kind = name.toLowerCase();
  const children = fenceContent(block, context.source);
  if (!CALLOUT_KINDS.has(kind)) {
    return { data: { type: "colon-fence", name, argument }, children };
  }
  // The argument follows the name's closing brace on the opening line.
  const nameEnd = context.source.indexOf("}", sourceStart(block, context.source)) + 1;
  const at = argument === null ? -1 : context.source.indexOf(argument, nameEnd);
  const title: PageInline[] =
    argument === null || at < 0
      ? []
      : [{ type: "text", value: argument, range: { start: at, end: at + argument.length } }];
  return { data: { type: "callout", kind, title }, children };
}

function stringAttribute(block: ParsedBlock, name: string): string | null {
  const value = block.attributes[name];
  return typeof value === "string" ? value : null;
}

/**
 * Whether an item is an empty task, `- [ ]` with nothing after the box on its line: the box
 * checked, or null for any other item. The parser reads that box as the item's text.
 */
function emptyTaskBox(item: ParsedBlock, source: string): boolean | null {
  const first = item.children[0];
  if (item.type !== "list-item" || first?.type !== "paragraph") return null;
  if (source.slice(sourceStart(item, source), first.range.start).includes("\n")) return null;
  const box = /^\[([ xX])\]$/u.exec(source.slice(first.range.start, first.range.end).trimEnd());
  return box === null ? null : box[1] !== " ";
}

/** The block's data, and the parsed blocks that become its children. */
function blockData(
  block: ParsedBlock,
  context: Context,
): { data: BlockData; children: ParsedBlock[] } {
  const { attributes, children } = block;
  const inline = () => pageInlines(block.inline ?? [], context);
  switch (block.type) {
    case "heading": {
      const depth = HEADING_DEPTHS.find((value) => value === attributes.depth) ?? 1;
      const anchor = context.slugger.slug(plainText(block.inline ?? []));
      return { data: { type: "heading", depth, anchor, inline: inline() }, children: [] };
    }
    case "paragraph":
      return { data: { type: "paragraph", inline: inline() }, children: [] };
    case "list": {
      const start = typeof attributes.start === "number" ? attributes.start : null;
      const ordered = attributes.ordered === true;
      const marker = listMarker(block, context.source);
      return { data: { type: "list", ordered, start, marker }, children };
    }
    case "list-item":
    case "task-item": {
      const box = emptyTaskBox(block, context.source);
      if (box !== null) {
        return {
          data: { type: "list-item", checked: box, inline: [] },
          children: children.slice(1),
        };
      }
      const checked = typeof attributes.checked === "boolean" ? attributes.checked : null;
      const [first, ...rest] = children;
      const text = first?.type === "paragraph" ? pageInlines(first.inline ?? [], context) : null;
      return {
        data: { type: "list-item", checked, inline: text ?? [] },
        children: text ? rest : children,
      };
    }
    case "quote":
      return { data: { type: "quote" }, children };
    case "callout":
      return {
        data: { type: "callout", kind: stringAttribute(block, "kind") ?? "note", title: inline() },
        children,
      };
    case "code":
      return {
        data: { type: "code", lang: stringAttribute(block, "lang"), text: block.value ?? "" },
        children: [],
      };
    case "table": {
      const read = children.map((row) =>
        row.children.map((cell) => cellInlines(pageInlines(cell.inline ?? [], context))),
      );
      // Every column with text, past the header's too; stray empty cells are left out.
      const columns = columnCount(read.map((row) => row.map((cell) => cell.length > 0)));
      const header = children[0]?.children ?? [];
      const align = Array.from(
        { length: columns },
        (_, column): TableAlign =>
          TABLE_ALIGNS.find((value) => value === header[column]?.attributes.align) ?? null,
      );
      // Every row filled out to every column with empty cells, so the table shows as a full grid.
      const rows = read.map((row) => [
        ...row.slice(0, columns),
        ...Array.from({ length: Math.max(columns - row.length, 0) }, (): PageInline[] => []),
      ]);
      const editable = tableLock(context.source, block) === null;
      return { data: { type: "table", align, rows, editable }, children: [] };
    }
    case "thematic-break":
      return { data: { type: "thematic-break" }, children: [] };
    case "colon-fence":
      return colonFenceData(block, context);
    default: {
      const reason = block.type === "html" ? "html" : "unsupported-syntax";
      return { data: opaqueData(block, reason, context), children: [] };
    }
  }
}

function opaqueData(block: ParsedBlock, reason: OpaqueReason, context: Context): BlockData {
  const kind = sourceKind(block, context.source);
  // Inside a quote its range can take the blank quote lines after it, which say nothing.
  const start = opaqueStart(block, context.source);
  const whole = textWithoutContainers(context.source, { start, end: block.range.end }).replace(
    /\s+$/u,
    "",
  );
  // A fence's body: the lines between its first and closing lines.
  const text = kind.type === "fence" ? whole.split("\n").slice(1, -1).join("\n") : whole;
  return { type: "opaque", reason, source: opaqueSource(block, context.source), kind, text };
}

/** What a block shown as its source is. */
function sourceKind(block: ParsedBlock, source: string): SourceKind {
  switch (block.type) {
    case "html":
      return { type: "html" };
    case "footnote-definition":
      return { type: "footnote" };
    case "colon-fence": {
      const name = stringAttribute(block, "name") ?? "";
      return block.issue === null ? { type: "fence", name } : { type: "broken-fence", name };
    }
    default:
      return /^\[[^\]]*\]:/u.test(opaqueSource(block, source))
        ? { type: "link-definition" }
        : { type: "other" };
  }
}

function pageBlock(block: ParsedBlock, key: string, context: Context): PageBlock {
  const { range, contentRange } = block;
  const { data, children } = blockData(block, context);
  return {
    key,
    id: block.idMarker?.id ?? null,
    range,
    byteRange: { start: context.byteOffset(range.start), end: context.byteOffset(range.end) },
    contentRange,
    data,
    children: children.map((child, index) => pageBlock(child, `${key}.${index}`, context)),
  };
}

/**
 * The parsed blocks as a Page's blocks, keyed "b0", "b0.1" and so on in document order. Headings
 * get GitHub's anchors, with `-1`, `-2` added to repeats.
 */
export function pageBlocks(blocks: ParsedBlock[], context: PageBlocksContext): PageBlock[] {
  const withSlugger = { ...context, slugger: new GithubSlugger() };
  return blocks.map((block, index) => pageBlock(block, `b${index}`, withSlugger));
}
