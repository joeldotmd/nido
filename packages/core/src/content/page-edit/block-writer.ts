import type { Nodes, Parents, PhrasingContent, RootContent } from "mdast";
import { defaultHandlers, toMarkdown, type Handle, type Options } from "mdast-util-to-markdown";
import type { EditBlock, EditBlockData, EditInline, ListMarker } from "../content-contract.js";
import { readMarkdownBlocks } from "../markdown-reader.js";
import { fitToPlace, withoutPlace } from "./block-place.js";
import { contentIndent, itemMarker, markerOf, remarked } from "./list-items.js";
import {
  calloutText,
  mostBodyColons,
  namedBlockText,
  type CalloutOpening,
  type NamedBlockOpening,
  type SourceFence,
} from "./callout-text.js";
import type { MarkdownStyle } from "./markdown-style.js";

declare module "mdast-util-to-markdown" {
  interface ConstructNameMap {
    /** Inside `~~strike~~`, as the GFM extension names it. */
    strikethrough: "strikethrough";
  }
}

/** How a list's items are written: their marker, and whether no blank line stands between them. */
export type ListShape = { marker: ListMarker; tight: boolean };

export type BlockWriterContext = {
  style: MarkdownStyle;
  /** A start block's text as it would stand at the top level, its ID comment included. */
  keptText: (key: string) => string;
  /** A start block's ID comment as written, or null when it has none. */
  idComment: (key: string) => string | null;
  /** A start list's shape, or null when the block isn't a list. */
  listShape: (key: string) => ListShape | null;
  /** A start list item's ID comment and its text from its marker, as it would stand at the top level. */
  keptItem: (key: string) => { comment: string | null; body: string };
  /** A table edit's lines, as they would stand at the top level. */
  tableLines: (block: Extract<EditBlock, { kind: "new" }>) => string[];
  /** How a start callout's first line is written, or null when the block isn't a callout. */
  calloutOpening: (key: string) => CalloutOpening | null;
  /** How a callout read from this Markdown was written, or null when it doesn't read as one. */
  calloutReadFrom: (source: { text: string; front: string }) => CalloutOpening | null;
  /** How a start named block's first lines are written, or null when the block isn't one. */
  namedBlockOpening: (key: string) => NamedBlockOpening | null;
  /** How a named block read from this Markdown was written, or null when it doesn't read as one. */
  namedBlockReadFrom: (source: { text: string; front: string }) => NamedBlockOpening | null;
  /** A start block's first and closing lines, or null when it isn't a fence shown as its source. */
  sourceFence: (key: string) => SourceFence | null;
  /** What a start code block's or source fence's first line holds after its language or name. */
  openingRest: (key: string) => string | null;
};

/** A closing bracket may end the address only if the address opened it. `bareAddress` checks. */
const BARE_URL = /^(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,:;!?'"\]*_~]$/u;

/**
 * Returns null unless the file reads the whole address back as the same link. A closing bracket the
 * address didn't open, or an underscore in the last labels of a `www.` domain, would cut it short.
 */
function bareAddress(node: Nodes): string | null {
  if (node.type !== "link" || node.title) return null;
  const [only, ...rest] = node.children;
  if (rest.length > 0 || only?.type !== "text" || !BARE_URL.test(only.value)) return null;
  // A bare "www." address reads as one with `http://` in front.
  const url = only.value.startsWith("www.") ? `http://${only.value}` : only.value;
  if (node.url !== url) return null;
  const [read] = readMarkdownBlocks(only.value);
  const [back, ...more] = read?.inline ?? [];
  const same = back?.type === "link" && back.href === url && back.range.end === only.value.length;
  return same && more.length === 0 ? only.value : null;
}

/** What may stand right before a bare address for it to read back as one: an edge or a space. */
const BARE_BEFORE = /^$|[\s(*_~]$/u;
/** Punctuation followed by a letter becomes part of the address. */
const BARE_AFTER = /^(?:$|\s|[.,:;!?'")\]]+(?:$|\s))/u;

/** The blocks whose end is the end of the text, where nothing more is written after a link. */
const TEXT_BLOCKS = new Set(["paragraph", "heading", "tableCell"]);

/**
 * The next sibling's text, with a stand-in letter for whatever is written after it, such as a
 * mark's signs. Null when something other than text comes next.
 */
function textAfter(node: Nodes, parent: Parents | undefined): string | null {
  if (!parent) return null;
  const siblings: readonly Nodes[] = parent.children;
  const index = siblings.indexOf(node);
  const next = siblings[index + 1];
  const more = (after: number) =>
    siblings.length > after || !TEXT_BLOCKS.has(parent.type) ? "x" : "";
  if (next === undefined) return more(index + 1);
  return next.type === "text" ? next.value + more(index + 2) : null;
}

/**
 * Write the address without `<>` only where the text around it won't stop it reading as a link or
 * add to it.
 */
const link: Handle = (node, parent, state, info) => {
  const after = textAfter(node, parent);
  const bare = bareAddress(node);
  return bare !== null && BARE_BEFORE.test(info.before) && after !== null && BARE_AFTER.test(after)
    ? bare
    : defaultHandlers.link(node, parent, state, info);
};

/** `~~strike~~`, without the GFM extension, which escapes `://` in plain text. */
const strike: Handle = (node, _parent, state, info) => {
  const tracker = state.createTracker(info);
  const exit = state.enter("strikethrough");
  let value = tracker.move("~~");
  value += state.containerPhrasing(node, { ...tracker.current(), before: value, after: "~" });
  value += tracker.move("~~");
  exit();
  return value;
};

/**
 * An escaped footnote mark (`\[^1]`) or reference link (`\[text]\[ref]`), unless `(`, `[` or `:`
 * follows and would make it a link or a definition.
 */
const ESCAPED_REFERENCE = /(?<!\\)\\\[(\^[^\s\\[\]]+|[^\\[\]]+\]\\\[[^\\[\]]*)\](?![([:])/gu;

/** Check for a pipe separately because this pattern also matches plain dashes. */
const DELIMITER_ROW = /^[ \t]*\|?(?:[ \t]*:?-+:?[ \t]*\|)*[ \t]*:?-+:?[ \t]*\|?[ \t]*$/u;

/** Escape the first pipe so a paragraph can't turn into a table when reopened. */
const withoutDelimiterRows = (written: string) =>
  written
    .split("\n")
    .map((line) =>
      line.includes("|") && DELIMITER_ROW.test(line) ? line.replace("|", "\\|") : line,
    )
    .join("\n");

/** A preceding digit blocks a www address but still allows an HTTP URL. */
const ADDRESS_START = /(?<![a-z])https?(?=:\/\/)|(?<![a-z0-9])www(?=\.)/giu;

/**
 * Escape each web address so one turned back into text stays text. The last character of `before`
 * decides whether an address can start here.
 */
function withoutAddresses(written: string, before: string): string {
  const prefix = before.slice(-1);
  return `${prefix}${written}`.replace(ADDRESS_START, "$&\\").slice(prefix.length);
}

/**
 * Leave footnote marks and reference links unescaped, so a paragraph edited around one keeps it
 * working. A line that would read as a table and a web address outside a link still get escaped.
 */
const text: Handle = (node, parent, state, info) => {
  const written = withoutDelimiterRows(
    `${defaultHandlers.text(node, parent, state, info)}${info.after}`
      .replace(ESCAPED_REFERENCE, (_match, inside: string) => `[${inside.replace("]\\[", "][")}]`)
      .slice(0, -info.after.length || undefined),
  );
  const inLink = state.stack.includes("label") || state.stack.includes("autolink");
  return inLink ? written : withoutAddresses(written, info.before);
};

function writerOptions(style: MarkdownStyle): Options {
  return {
    bullet: style.bullet,
    emphasis: style.emphasis,
    strong: style.emphasis,
    fence: style.fence,
    rule: style.rule,
    fences: true,
    listItemIndent: "one",
    resourceLink: false,
    handlers: { link, delete: strike, text },
    unsafe: [
      { character: "~", inConstruct: "phrasing" },
      // A line of colons alone would end a fence around it: `\:::` reads as the colons.
      { character: ":", atBreak: true, after: ":{2,}[ \\t]*(?:[\\r\\n]|$)" },
      // A line opening with colons and a name would open one: `\:::{math}` reads as its text.
      { character: ":", atBreak: true, after: ":{2,}\\{" },
    ],
  };
}

const TRAILING_SPACE = /[ \t]+$/u;

/** The inline content without the spaces at its end, which Core drops when it writes. */
export function withoutTrailingSpace(items: EditInline[]): EditInline[] {
  const last = items[items.length - 1];
  if (last === undefined) return items;
  const rest = items.slice(0, -1);
  switch (last.type) {
    case "text": {
      const value = last.value.replace(TRAILING_SPACE, "");
      return value === "" ? withoutTrailingSpace(rest) : [...rest, { type: "text", value }];
    }
    case "emphasis":
    case "strong":
    case "strike":
    case "underline": {
      // A mark around nothing but spaces goes with them.
      const children = withoutTrailingSpace(last.children);
      return children.length === 0 ? withoutTrailingSpace(rest) : [...rest, { ...last, children }];
    }
    case "link":
      return [...rest, { ...last, children: withoutTrailingSpace(last.children) }];
    default:
      return items;
  }
}

/** Spaces before a line break or at the end are dropped; the rest is written as sent. */
function trimmedLines(items: EditInline[]): EditInline[] {
  const lines: EditInline[][] = [[]];
  for (const item of items) {
    if (item.type === "break") lines.push([]);
    else lines[lines.length - 1]!.push(item);
  }
  return lines.flatMap((line, index) => {
    const trimmed = withoutTrailingSpace(line);
    return index === 0 ? trimmed : [{ type: "break" }, ...trimmed];
  });
}

/**
 * Write an underline that fills a bold, italic or strikethrough around it instead. Next to `<u>`
 * or `</u>`, the mark's signs can't open or close between letters.
 */
function underlineOutside(item: EditInline): EditInline {
  if (item.type !== "strong" && item.type !== "emphasis" && item.type !== "strike") return item;
  const children = item.children.map(underlineOutside);
  const [only, ...rest] = children;
  return only?.type === "underline" && rest.length === 0
    ? { type: "underline", children: [{ ...item, children: only.children }] }
    : { ...item, children };
}

function phrasing(items: EditInline[]): PhrasingContent[] {
  return items.map(underlineOutside).flatMap((item): PhrasingContent | PhrasingContent[] => {
    switch (item.type) {
      case "text":
        return { type: "text", value: item.value };
      case "emphasis":
        return { type: "emphasis", children: phrasing(item.children) };
      case "strong": {
        const children = phrasing(item.children);
        const [only, ...rest] = children;
        // Bold around only italic is written as italic around bold: `***x***`, which reads back the same.
        return only?.type === "emphasis" && rest.length === 0
          ? { type: "emphasis", children: [{ type: "strong", children: only.children }] }
          : { type: "strong", children };
      }
      case "strike":
        return { type: "delete", children: phrasing(item.children) };
      case "underline": {
        // Markdown has no underline: it's written as the HTML tags around it, which read back
        // as it.
        const children = phrasing(item.children);
        return children.length === 0
          ? []
          : [{ type: "html", value: "<u>" }, ...children, { type: "html", value: "</u>" }];
      }
      case "code":
        return { type: "inlineCode", value: item.value };
      case "link":
        return {
          type: "link",
          url: item.href,
          title: item.title,
          children: phrasing(item.children),
        };
      case "break":
        return { type: "break" };
      case "wiki-link":
      case "image":
      case "html":
        // Pieces the editor can't edit go back as their exact source.
        return { type: "html", value: item.source };
    }
  });
}

/** The node of a block the writer writes itself, or null for one it doesn't write yet. */
function leafNode(data: EditBlockData, rest: string | null = null): RootContent | null {
  switch (data.type) {
    case "paragraph":
      return { type: "paragraph", children: phrasing(trimmedLines(data.inline)) };
    case "heading":
      return { type: "heading", depth: data.depth, children: phrasing(trimmedLines(data.inline)) };
    case "code":
      // The rest of the first line goes after a language; without one it would read as the language.
      return {
        type: "code",
        lang: data.lang,
        meta: data.lang === null ? null : rest,
        value: data.text,
      };
    case "thematic-break":
      return { type: "thematicBreak" };
    case "quote":
    case "list":
    case "list-item":
    case "table":
    case "callout":
    case "colon-fence":
    case "source":
      return null;
  }
}

function leafText(node: RootContent, style: MarkdownStyle): string {
  return toMarkdown({ type: "root", children: [node] }, writerOptions(style)).replace(/\n$/u, "");
}

/** Inline content written as a paragraph's text in the style, spaces at its lines' ends dropped. */
export function inlineText(items: EditInline[], style: MarkdownStyle): string {
  return leafText({ type: "paragraph", children: phrasing(trimmedLines(items)) }, style);
}

/**
 * Continue the existing marker and spacing because changing markers starts a separate list. New
 * lists use the configured style without blank lines.
 */
export function newListShape(
  block: Extract<EditBlock, { kind: "new" }>,
  context: BlockWriterContext,
): ListShape | null {
  if (block.data.type !== "list") return null;
  const ordered = block.data.ordered;
  const continued = block.continues === null ? null : context.listShape(block.continues);
  if (continued !== null && isOrdered(continued.marker) === ordered) return continued;
  return { marker: ordered ? context.style.ordered : context.style.bullet, tight: true };
}

export function isOrdered(marker: ListMarker): boolean {
  return marker === "." || marker === ")";
}

/** Written items, and the first line of the last one. */
export type WrittenItems = { text: string; lastLine: string | null };

/**
 * Indent each ID comment under the item before it; for the first item that's `previous`, the
 * earlier item's first line. Callers must refuse an ID on a list's first item, where the comment
 * would belong to the list.
 */
export function writeItems(
  items: EditBlock[],
  shape: ListShape,
  start: number,
  previous: string | null,
  context: BlockWriterContext,
): WrittenItems {
  const parts: string[] = [];
  let before = previous;
  items.forEach((item, index) => {
    const { comment, body } = itemText(item, itemMarker(shape.marker, start + index), context);
    const indent = before === null ? "" : " ".repeat(contentIndent(before));
    parts.push(comment === null ? body : `${indent}${comment}\n${body}`);
    before = body.split("\n", 1)[0]!;
  });
  return { text: parts.join(shape.tight ? "\n" : "\n\n"), lastLine: before };
}

function itemText(
  item: EditBlock,
  marker: string,
  context: BlockWriterContext,
): { comment: string | null; body: string } {
  if (item.kind === "keep") {
    const { comment, body } = context.keptItem(item.key);
    return { comment, body: remarked(body, marker) };
  }
  if (item.kind !== "new" || item.data.type !== "list-item") {
    throw new Error("A list holds only list items.");
  }
  const comment = item.continues === null ? null : context.idComment(item.continues);
  return { comment, body: newItemText(item.data, item.children, marker, context) };
}

/** Nested lists may follow text immediately. Separate other child blocks with a blank line. */
function newItemText(
  data: Extract<EditBlockData, { type: "list-item" }>,
  children: EditBlock[],
  marker: string,
  context: BlockWriterContext,
): string {
  const box = data.checked === null ? "" : data.checked ? " [x]" : " [ ]";
  const indent = " ".repeat(marker.length + 1);
  const words = inlineText(data.inline, context.style);
  let text = words === "" ? marker + box : `${marker}${box} ${fitToPlace(words, indent)}`;
  children.forEach((child, index) => {
    const written = writeBlock(child, context);
    const isList =
      (child.kind === "new" && child.data.type === "list") ||
      (child.kind === "keep" && context.listShape(child.key) !== null);
    // A task box counts as text even when the item has no words.
    const nextLine = (words === "" && box === "") || (isList && followsText(written));
    const gap = index === 0 && nextLine ? "\n" : "\n\n";
    text += `${gap}${indent}${fitToPlace(written, indent)}`;
  });
  return text;
}

/**
 * Whether a list can start on the line right after text. One with an empty first item, or numbered
 * from anything but 1, would read as more of the text there, so it needs a blank line first.
 */
export function followsText(list: string): boolean {
  const line = list.split("\n", 1)[0]!;
  if (line.startsWith("<!--")) return true;
  const marker = markerOf(line);
  return (
    marker !== null &&
    (marker.number === null || marker.number === 1) &&
    line.slice(marker.text.length).trim() !== ""
  );
}

/**
 * With a name, the text becomes the body of the fence it continues, and that fence's first line
 * gets the name.
 */
export function sourceText(
  data: Extract<EditBlockData, { type: "source" }>,
  fence: SourceFence | null,
): string {
  const typed = withLineFeeds(data.text);
  // Blank lines at either end of a whole block can't be part of it; inside a fence they can.
  if (data.name === null || fence === null) return typed.replace(/\n+$/u, "").replace(/^\n+/u, "");
  // Replace only the first brace pair. A callback keeps $ sequences in the name literal.
  const name = `{${data.name}}`;
  let first = fence.first.replace(/\{[^}]*\}/u, () => name);
  let closing = fence.closing;
  // A line of colons in a code block's text would end the fence it becomes: more colons go around.
  const most = mostBodyColons(typed, fence.tightQuote);
  if (most >= /^:*/u.exec(first)![0].length) {
    const colons = ":".repeat(most + 1);
    first = first.replace(/^:+/u, colons);
    closing = closing.replace(/^:+/u, colons);
  }
  return [first, ...(typed === "" ? [] : [typed]), closing].join("\n");
}

export function withLineFeeds(text: string): string {
  return text.replace(/\r\n?/gu, "\n");
}

/**
 * Returns top-level Markdown without a trailing newline. Callers supply container prefixes and
 * must use `writeItems` for list items.
 */
export function writeBlock(block: EditBlock, context: BlockWriterContext): string {
  switch (block.kind) {
    case "keep":
      return context.keptText(block.key);
    case "exact":
      return withoutPlace(withLineFeeds(block.text), block.front).replace(/\n+$/u, "");
    case "new": {
      const comment = block.continues === null ? null : context.idComment(block.continues);
      const body = newBlockText(block, context);
      return comment === null ? body : `${comment}\n${body}`;
    }
  }
}

function newBlockText(
  block: Extract<EditBlock, { kind: "new" }>,
  context: BlockWriterContext,
): string {
  if (block.data.type === "quote") {
    const inside = block.children.map((child) => writeBlock(child, context)).join("\n\n");
    return inside === "" ? ">" : `> ${fitToPlace(inside, "> ")}`;
  }
  if (block.data.type === "table") return context.tableLines(block).join("\n");
  if (block.data.type === "source") {
    const fence = block.continues === null ? null : context.sourceFence(block.continues);
    return sourceText(block.data, fence);
  }
  if (block.data.type === "callout") {
    const inside = block.children.map((child) => writeBlock(child, context)).join("\n\n");
    const { readFrom } = block.data;
    const opening =
      block.continues !== null
        ? context.calloutOpening(block.continues)
        : readFrom === undefined
          ? null
          : context.calloutReadFrom(readFrom);
    const title = inlineText(block.data.title, context.style);
    return calloutText(block.data.kind, title, inside, opening);
  }
  if (block.data.type === "colon-fence") {
    const inside = block.children.map((child) => writeBlock(child, context)).join("\n\n");
    const { readFrom } = block.data;
    const opening =
      block.continues !== null
        ? context.namedBlockOpening(block.continues)
        : readFrom === undefined
          ? null
          : context.namedBlockReadFrom(readFrom);
    return namedBlockText(block.data.name, block.data.argument, inside, opening);
  }
  const shape = newListShape(block, context);
  if (shape !== null) {
    const start = block.data.type === "list" ? (block.data.start ?? 1) : 1;
    return writeItems(block.children, shape, start, null, context).text;
  }
  const node = leafNode(
    block.data,
    block.continues === null ? null : context.openingRest(block.continues),
  );
  if (node === null) throw new Error(`A ${block.data.type} block is written only in a list.`);
  return leafText(node, context.style);
}
