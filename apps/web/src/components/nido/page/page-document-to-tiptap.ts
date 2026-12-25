import type {
  BlockData,
  LinkFragment,
  LinkTarget,
  PageBlock,
  PageDocument,
  PageInline,
} from "@nido/core/content-contract";
import type { JSONContent } from "@tiptap/react";

export type ItemLinkTarget = Extract<LinkTarget, { kind: "item" }>;

/** Where a Page's links and images go, which Page mode reads from its router and Nest. */
export type PageLinks = {
  /** An item link's public address, and the address the router navigates to. */
  item(target: ItemLinkTarget): { href: string; route: string };
  /** The address of a file's bytes in the Nest, for an image. */
  raw(path: string): string;
};

export type BrokenReason = Extract<LinkTarget, { kind: "broken" }>["reason"];

/** Why a broken link goes nowhere, in the words its tooltip and popup show. */
export const BROKEN_REASONS: Record<BrokenReason, string> = {
  "not-found": "No item at this link.",
  "outside-nest": "This link points outside the Nest.",
  ambiguous: "More than one item matches this link.",
  "unsafe-scheme": "Links that run code are not allowed due to security reasons.",
  "office-app": "Links that open Office apps are not allowed due to browser security reasons.",
  "local-file": "The browser blocks links to files on this computer.",
};

/** The `#…` a link goes to on its Page: a heading's anchor or a block's ID. */
export const fragmentId = (fragment: LinkFragment) =>
  fragment.kind === "heading" ? fragment.anchor : fragment.blockId;

type MarkJSON = NonNullable<JSONContent["marks"]>[number];

/** What mapping a Page needs besides its blocks: where links go, and the Page's text. */
type Reading = { links: PageLinks; text: string };

/** Where a link goes, as the link mark and the wiki link node hold it. */
function linkAttributes(link: LinkTarget, written: string | null, links: PageLinks) {
  // A `nido:` title holds the ID Nido wrote, not words for a reader.
  const title = written?.startsWith("nido:") ? null : written;
  switch (link.kind) {
    case "item": {
      const { href, route } = links.item(link);
      return { kind: "item", href, route, path: link.path, itemId: link.id, title };
    }
    case "fragment":
      return { kind: "fragment", href: `#${fragmentId(link.fragment)}`, title };
    case "external":
      return { kind: "external", href: link.href, title };
    case "broken":
      return { kind: "broken", title: BROKEN_REASONS[link.reason] };
  }
}

/** A piece's Markdown, as written. */
const sourceOf = (piece: { range: { start: number; end: number } }, text: string) =>
  text.slice(piece.range.start, piece.range.end);

function imageAttributes(image: Extract<PageInline, { type: "image" }>, reading: Reading) {
  const { link, alt } = image;
  const source = sourceOf(image, reading.text);
  if (link.kind === "item") return { src: reading.links.raw(link.path), alt, source };
  if (link.kind === "external") return { href: link.href, alt, source };
  const title =
    link.kind === "broken" ? BROKEN_REASONS[link.reason] : "This image isn't a file in the Nest.";
  return { alt, title, source };
}

const MARKS = {
  emphasis: "italic",
  strong: "bold",
  underline: "underline",
  strike: "strike",
} as const;

/**
 * Inline content as Tiptap text and inline nodes, each carrying `marks`. Wiki links, images and
 * inline HTML are single nodes that keep their source.
 */
function inlineNodes(
  inline: PageInline[],
  reading: Reading,
  marks: MarkJSON[] = [],
): JSONContent[] {
  const marked = (node: JSONContent, nodeMarks = marks): JSONContent =>
    nodeMarks.length > 0 ? { ...node, marks: nodeMarks } : node;
  const textNode = (value: string, textMarks = marks): JSONContent[] =>
    value === "" ? [] : [marked({ type: "text", text: value }, textMarks)];
  return inline.flatMap((node): JSONContent[] => {
    switch (node.type) {
      case "text":
        return textNode(node.value);
      case "code":
        return textNode(node.value, [...marks, { type: "code" }]);
      case "emphasis":
      case "strong":
      case "underline":
      case "strike":
        return inlineNodes(node.children, reading, [...marks, { type: MARKS[node.type] }]);
      case "link": {
        const attrs = {
          ...linkAttributes(node.link, node.title, reading.links),
          rawHref: node.href,
          rawTitle: node.rawTitle,
        };
        return inlineNodes(node.children, reading, [...marks, { type: "nidoLink", attrs }]);
      }
      case "wiki-link": {
        const attrs = {
          ...linkAttributes(node.link, null, reading.links),
          label: node.label ?? node.target,
          source: sourceOf(node, reading.text),
        };
        return [marked({ type: "nidoWikiLink", attrs })];
      }
      case "html":
        return [marked({ type: "nidoHtml", attrs: { source: sourceOf(node, reading.text) } })];
      case "image":
        return [marked({ type: "nidoImage", attrs: imageAttributes(node, reading) })];
      case "break":
        return [{ type: "hardBreak" }];
    }
  });
}

const paragraph = (content: JSONContent[]): JSONContent =>
  content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" };

/** A list item's first paragraph, then its other blocks. */
function listItemContent(block: PageBlock, inline: PageInline[], reading: Reading, prefix = "") {
  const first = inlineNodes(inline, reading);
  return [
    paragraph(prefix === "" ? first : [{ type: "text", text: prefix }, ...first]),
    ...blockNodes(block.children, reading),
  ];
}

/** The text in front of `offset` on its line. */
const frontAt = (text: string, offset: number) =>
  text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);

/**
 * The attributes of a block a save sends as read, or writes the way it was read, as a callout: its
 * exact text (`exact`) and the text in front of its first line (`front`).
 */
function locked(block: PageBlock, text: string) {
  return {
    key: block.key,
    blockId: block.id,
    range: block.range,
    exact: sourceOf(block, text),
    front: frontAt(text, block.range.start),
  };
}

/** The labels of colon fences Nido shows as source, by their name in lower case. */
const FENCE_LABELS = new Map([
  ["math", "Math"],
  ["mermaid", "Diagram"],
  ["code", "Code"],
  ["code-block", "Code"],
  ["code-cell", "Code"],
  ["sourcecode", "Code"],
  ["csv-table", "CSV table"],
  ["raw", "Raw"],
  ["eval-rst", "reStructuredText"],
]);

/** The label naming a source block's kind: a fence's by its name, another name as written. */
export function sourceLabel(data: Extract<BlockData, { type: "opaque" }>): string {
  const { kind } = data;
  switch (kind.type) {
    case "html":
      return "HTML";
    case "footnote":
      return "Footnote";
    case "link-definition":
      return "Link definition";
    case "fence":
    case "broken-fence":
      return FENCE_LABELS.get(kind.name.toLowerCase()) ?? kind.name;
    case "other":
      return "Source";
  }
}

function blockNode(block: PageBlock, reading: Reading): JSONContent {
  const attrs = { key: block.key, blockId: block.id, range: block.range };
  const { data } = block;
  switch (data.type) {
    case "heading":
      return {
        type: "heading",
        attrs: { ...attrs, level: data.depth, anchor: data.anchor },
        content: inlineNodes(data.inline, reading),
      };
    case "paragraph":
      return { ...paragraph(inlineNodes(data.inline, reading)), attrs };
    case "list": {
      const items = block.children.flatMap((child) =>
        child.data.type === "list-item" ? [{ child, item: child.data }] : [],
      );
      // A task list is a bullet list whose items all have boxes; a box in any other list stays
      // as its text.
      const tasks = !data.ordered && items.every(({ item }) => item.checked !== null);
      return {
        type: tasks ? "taskList" : data.ordered ? "orderedList" : "bulletList",
        attrs: data.ordered
          ? { ...attrs, marker: data.marker, start: data.start }
          : { ...attrs, marker: data.marker },
        content: items.map(({ child, item }) => {
          const attrs = { key: child.key, blockId: child.id, range: child.range };
          if (tasks) {
            return {
              type: "taskItem",
              attrs: { ...attrs, checked: item.checked },
              content: listItemContent(child, item.inline, reading),
            };
          }
          const box = item.checked === null ? null : item.checked ? "[x] " : "[ ] ";
          return {
            type: "listItem",
            attrs: { ...attrs, box },
            content: listItemContent(child, item.inline, reading, box ?? ""),
          };
        }),
      };
    }
    case "list-item":
      // Core puts list items only inside lists.
      return { type: "listItem", attrs, content: listItemContent(block, data.inline, reading) };
    case "quote": {
      const content = blockNodes(block.children, reading);
      return { type: "blockquote", attrs, content: content.length > 0 ? content : [paragraph([])] };
    }
    case "callout": {
      const title = inlineNodes(data.title, reading);
      return {
        type: "callout",
        attrs: { ...locked(block, reading.text), kind: data.kind },
        content: [
          // Its title line, empty when it has none, so a title can be typed in.
          title.length > 0 ? { type: "calloutTitle", content: title } : { type: "calloutTitle" },
          ...blockNodes(block.children, reading),
          // An empty paragraph with no key, so the body can be typed in. A save sends it only once
          // something is typed in it.
          ...(title.length === 0 && block.children.length === 0 ? [paragraph([])] : []),
        ],
      };
    }
    case "colon-fence": {
      const content = blockNodes(block.children, reading);
      return {
        type: "colonFence",
        attrs: { ...locked(block, reading.text), name: data.name, argument: data.argument },
        content: content.length > 0 ? content : [paragraph([])],
      };
    }
    case "code":
      return {
        type: "nidoCode",
        attrs: { ...attrs, language: data.lang },
        content: data.text === "" ? [] : [{ type: "text", text: data.text }],
      };
    case "table":
      return {
        type: "table",
        attrs: { ...locked(block, reading.text), editable: data.editable },
        content: data.rows.map((row, rowIndex) => ({
          type: "tableRow",
          content: row.map((cell, column) => ({
            type: rowIndex === 0 ? "tableHeader" : "tableCell",
            attrs: { align: data.align[column] ?? null },
            content: [paragraph(inlineNodes(cell, reading))],
          })),
        })),
      };
    case "thematic-break":
      return { type: "horizontalRule", attrs };
    case "opaque":
      return {
        type: "opaque",
        attrs: {
          ...locked(block, reading.text),
          label: sourceLabel(data),
          name: data.kind.type === "fence" ? data.kind.name : null,
        },
        content: data.text === "" ? [] : [{ type: "text", text: data.text }],
      };
  }
}

function blockNodes(blocks: PageBlock[], reading: Reading): JSONContent[] {
  return blocks.map((block) => blockNode(block, reading));
}

/**
 * A Page's blocks as Tiptap JSON. Each node carries its block's `key`, `id` and `range`, and a
 * heading its `anchor`. A callout, named block, table or source block also carries its exact text
 * and the text in front of it. Links keep their `href` and title as written. The frontmatter isn't
 * shown.
 */
export function pageDocumentToTiptap(document: PageDocument, links: PageLinks): JSONContent {
  const content = blockNodes(document.blocks, { links, text: document.text });
  return { type: "doc", content: content.length > 0 ? content : [paragraph([])] };
}

/** How many blocks a Page has, nested ones included. */
export function countBlocks(blocks: PageBlock[]): number {
  return blocks.reduce((count, block) => count + 1 + countBlocks(block.children), 0);
}
