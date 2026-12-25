import {
  readMarkdownBlocks,
  schemeLinkTarget,
  type ParsedBlock,
  type ParsedInline,
  type SourceRange,
} from "@nido/core/markdown-reader";
import type { JSONContent } from "@tiptap/react";

type MarkJSON = NonNullable<JSONContent["marks"]>[number];

const MARKS = {
  emphasis: "italic",
  strong: "bold",
  underline: "underline",
  strike: "strike",
} as const;

/** The pasted Markdown a range covers, as written. */
const written = (source: string, range: SourceRange) => source.slice(range.start, range.end);

/** Nested formatting can repeat a mark, but the editor allows only one of each type. */
const withMark = (marks: MarkJSON[], mark: MarkJSON): MarkJSON[] =>
  marks.some((other) => other.type === mark.type) ? marks : [...marks, mark];

const textNode = (value: string, marks: MarkJSON[]): JSONContent[] =>
  value === "" ? [] : [{ type: "text", text: value, ...(marks.length > 0 ? { marks } : {}) }];

/**
 * Markdown kept as its text, marked so a save writes it back as written. `kind` is what it was; a
 * link to a path goes as raw source ("html").
 */
const writtenNode = (value: string, kind: string, marks: MarkJSON[]): JSONContent[] =>
  textNode(value, [...marks, { type: "nidoWritten", attrs: { kind } }]);

/**
 * Inline Markdown as editor text. Web links and plain formatting keep their marks. Anything else,
 * such as an image, a wiki link or a link to a path, stays as written, marked so a save writes it
 * back that way.
 */
function inlineNodes(
  inline: ParsedInline[],
  source: string,
  marks: MarkJSON[] = [],
): JSONContent[] {
  return inline.flatMap((node): JSONContent[] => {
    switch (node.type) {
      case "text":
        return textNode(node.value, marks);
      case "html":
        return writtenNode(node.value, "html", marks);
      case "code":
        return textNode(node.value, withMark(marks, { type: "code" }));
      case "emphasis":
      case "strong":
      case "underline":
      case "strike":
        return inlineNodes(node.children, source, withMark(marks, { type: MARKS[node.type] }));
      case "link": {
        // A link with no scheme points into a Nest the paste may not come from, so it stays as
        // written and a save writes it so. One with an unsafe scheme must never become a link, here
        // or in the file, so it's plain text.
        const target = schemeLinkTarget(node.href);
        if (target === null) return writtenNode(written(source, node.range), "html", marks);
        if (target.kind !== "external") return textNode(written(source, node.range), marks);
        const link = {
          type: "nidoLink",
          attrs: { kind: "external", href: target.href, title: node.title },
        };
        return inlineNodes(node.children, source, withMark(marks, link));
      }
      case "break":
        return [{ type: "hardBreak" }];
      case "wiki-link":
      case "image":
        return writtenNode(written(source, node.range), node.type, marks);
    }
  });
}

const paragraph = (content: JSONContent[]): JSONContent =>
  content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" };

/** A block kept as its Markdown lines as written, in one paragraph, without its ID comment. */
function asWritten(block: ParsedBlock, source: string): JSONContent {
  const start = block.idMarker ? block.contentRange.start : block.range.start;
  return paragraph(textNode(source.slice(start, block.range.end), []));
}

/**
 * A list item's blocks. The editor's list items must start with a paragraph, so an empty one goes
 * before a code block, quote, heading or list. `written` is a box's text, such as `[ ] `, which
 * stays as written in a list that isn't a to-do list; null when there's none.
 */
function listItemContent(item: ParsedBlock, source: string, written: string | null): JSONContent[] {
  const content = blockNodes(item.children, source);
  const box: JSONContent[] = written === null ? [] : [{ type: "text", text: written }];
  const [first, ...rest] = content;
  if (first?.type !== "paragraph") return [paragraph(box), ...content];
  if (box.length === 0) return content;
  return [{ ...first, content: [...box, ...(first.content ?? [])] }, ...rest];
}

function listNode(list: ParsedBlock, source: string): JSONContent {
  const ordered = list.attributes.ordered === true;
  // Only a bulleted list whose items all have boxes is a to-do list. A box in any other list stays
  // as its text, as a Page shows it.
  const tasks = !ordered && list.children.every((item) => item.type === "task-item");
  return {
    type: tasks ? "taskList" : ordered ? "orderedList" : "bulletList",
    ...(ordered ? { attrs: { start: list.attributes.start } } : {}),
    content: list.children.map((item) => listItemNode(item, source, tasks)),
  };
}

/**
 * A list item. In a list that isn't a to-do list, a box is the item's text, marked on the item as
 * `box` so a save reads it back as a box, as for a Page's own items.
 */
function listItemNode(item: ParsedBlock, source: string, tasks: boolean): JSONContent {
  const checked = item.attributes.checked === true;
  if (tasks) {
    return { type: "taskItem", attrs: { checked }, content: listItemContent(item, source, null) };
  }
  const box = item.type === "task-item" ? (checked ? "[x] " : "[ ] ") : null;
  const node = { type: "listItem", content: listItemContent(item, source, box) };
  return box === null ? node : { ...node, attrs: { box } };
}

/** A `<br>` as written in a cell, which a cell's file reads as a line break. */
const LINE_BREAK_TAG = /^<br[ \t]*\/?>$/iu;

/** A cell's inline Markdown, each `<br>` in it a line break, as a file's cell reads it. */
function cellInline(inline: ParsedInline[]): ParsedInline[] {
  return inline.map((node): ParsedInline => {
    if (node.type === "html" && LINE_BREAK_TAG.test(node.value)) {
      return { type: "break", range: node.range };
    }
    return "children" in node ? { ...node, children: cellInline(node.children) } : node;
  });
}

/**
 * A table as Core reads a Page's: the first row is the header, every row is as wide as it, and each
 * cell carries its column's alignment.
 */
function tableNode(table: ParsedBlock, source: string): JSONContent {
  const align = (table.children[0]?.children ?? []).map((cell) =>
    typeof cell.attributes.align === "string" ? cell.attributes.align : null,
  );
  return {
    type: "table",
    content: table.children.map((row, index) => ({
      type: "tableRow",
      content: align.map((alignment, column) => ({
        type: index === 0 ? "tableHeader" : "tableCell",
        attrs: { align: alignment },
        content: [paragraph(inlineNodes(cellInline(row.children[column]?.inline ?? []), source))],
      })),
    })),
  };
}

function blockNode(block: ParsedBlock, source: string): JSONContent {
  switch (block.type) {
    case "heading":
      return {
        type: "heading",
        attrs: { level: block.attributes.depth },
        content: inlineNodes(block.inline ?? [], source),
      };
    case "paragraph":
      return paragraph(inlineNodes(block.inline ?? [], source));
    case "list":
      return listNode(block, source);
    case "quote": {
      const content = blockNodes(block.children, source);
      return { type: "blockquote", content: content.length > 0 ? content : [paragraph([])] };
    }
    case "code":
      return {
        type: "nidoCode",
        attrs: {
          language: typeof block.attributes.lang === "string" ? block.attributes.lang : null,
        },
        content: block.value ? [{ type: "text", text: block.value }] : [],
      };
    case "thematic-break":
      return { type: "horizontalRule" };
    case "table":
      return tableNode(block, source);
    default:
      // Callouts, HTML, colon fences and footnotes can't be edited yet.
      return asWritten(block, source);
  }
}

function blockNodes(blocks: ParsedBlock[], source: string): JSONContent[] {
  return blocks.map((block) => blockNode(block, source));
}

/**
 * Pasted Markdown as the Page editor's blocks, read by Core's Markdown reader. Anything a Page
 * can't edit yet, such as an image, a callout, a wiki link or HTML, arrives as plain text, as
 * written. Pasted blocks are new: they carry no block ID, key or source range.
 */
export function markdownToPasteContent(text: string): JSONContent[] {
  // A pasted text's Windows line endings would stay inside its blocks' text.
  const source = text.replace(/\r\n?/gu, "\n");
  return blockNodes(readMarkdownBlocks(source), source);
}
