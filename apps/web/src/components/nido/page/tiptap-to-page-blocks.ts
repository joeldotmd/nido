import type { EditBlockData, EditInline, HeadingDepth } from "@nido/core/content-contract";
import type { Mark, Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { LIST_TYPES } from "./page-schema";

/**
 * The reverse of `pageDocumentToTiptap`: the editor's nodes as the blocks and inline content a save
 * sends. These are plain functions on the editor's document, which know nothing of requests.
 */

/** A node's string attribute, or null. */
export function stringAttribute(node: { attrs: Record<string, unknown> }, name: string) {
  const value = node.attrs[name];
  return typeof value === "string" ? value : null;
}

/** The start document's key a node carries, or null for a node made in the editor. */
export const keyOf = (node: ProseMirrorNode) => stringAttribute(node, "key");

/** Whether a save sends this block as it was read, having no shape for its own part: a table Core can't save. */
export const isSentAsRead = (node: ProseMirrorNode) =>
  node.type.name === "table" && node.attrs.editable === false;

export const isList = (node: ProseMirrorNode) => LIST_TYPES.includes(node.type.name);
export const isListItem = (node: ProseMirrorNode) => node.type.name === "listItem";

/**
 * Name the type of an item in `list`, as the menus do. An item with a checkbox is a to-do, also in
 * a numbered list.
 */
export function itemRowId(list: ProseMirrorNode, item: ProseMirrorNode) {
  if (item.attrs.checked !== null) return "toDo";
  return list.type.name === "orderedList" ? "numberedList" : "bulletedList";
}

/** The row of the list item or quote nearest around the cursor, or null outside both. */
export function rowAround($from: ResolvedPos) {
  for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (isListItem(node)) return itemRowId($from.node(depth - 1), node);
    if (node.type.name === "blockquote") return "quote";
  }
  return null;
}

/** A paragraph with nothing a reader would see: a save never sends one. */
export function isEmptyParagraph(node: ProseMirrorNode): boolean {
  if (node.type.name !== "paragraph") return false;
  for (let index = 0; index < node.childCount; index++) {
    const child = node.child(index);
    if (child.type.name === "hardBreak") continue;
    // Only spaces and tabs: a no-break space is text, and Core counts its paragraph.
    if (!child.isText || !/^[ \t]*$/u.test(child.text ?? "")) return false;
  }
  return true;
}

/**
 * The blocks a node holds, as a save counts them. A list item's first paragraph is the item's own
 * text, and a callout's title and a table's cells aren't blocks either. A paragraph that shows
 * nothing isn't a block unless `counts` says it is: Core counts one that holds what the editor
 * doesn't show, such as `[](x)`.
 */
export function childBlocks(
  node: ProseMirrorNode,
  counts: (paragraph: ProseMirrorNode) => boolean = () => false,
): ProseMirrorNode[] {
  if (node.isTextblock || node.isLeaf || node.type.name === "table") return [];
  const blocks: ProseMirrorNode[] = [];
  node.forEach((child, _offset, index) => {
    if (isListItem(node) && index === 0) return;
    if (child.type.name === "calloutTitle") return;
    if (isEmptyParagraph(child) && !counts(child)) return;
    blocks.push(child);
  });
  return blocks;
}

/** The blocks of a node in the start document: there every paragraph from Core counts. */
export const startChildBlocks = (node: ProseMirrorNode) =>
  childBlocks(node, (paragraph) => keyOf(paragraph) !== null);

/** `children` inside what `mark` stands for, or null for a mark a save doesn't write. */
function wrapped(mark: Mark, children: EditInline[]): EditInline | null {
  switch (mark.type.name) {
    case "italic":
      return { type: "emphasis", children };
    case "bold":
      return { type: "strong", children };
    case "underline":
      return { type: "underline", children };
    case "strike":
      return { type: "strike", children };
    case "nidoLink":
      return {
        type: "link",
        // A link made in the editor has no `href` as written.
        href: stringAttribute(mark, "rawHref") ?? stringAttribute(mark, "href") ?? "",
        title: stringAttribute(mark, "rawTitle"),
        children,
      };
    default:
      return null;
  }
}

/** What text marked as written was: a link to a path or anything else goes as raw source. */
function writtenKind(kind: string | null): "wiki-link" | "image" | "html" {
  return kind === "wiki-link" || kind === "image" ? kind : "html";
}

/** One inline node as a save sends it, without the marks around it; null for one it can't send. */
function inlinePiece(node: ProseMirrorNode): EditInline | null {
  switch (node.type.name) {
    case "text": {
      const written = node.marks.find((mark) => mark.type.name === "nidoWritten");
      if (written !== undefined) {
        return { type: writtenKind(stringAttribute(written, "kind")), source: node.text ?? "" };
      }
      return node.marks.some((mark) => mark.type.name === "code")
        ? { type: "code", value: node.text ?? "" }
        : { type: "text", value: node.text ?? "" };
    }
    case "hardBreak":
      return { type: "break" };
    case "nidoWikiLink":
      return { type: "wiki-link", source: stringAttribute(node, "source") ?? "" };
    case "nidoImage":
      return { type: "image", source: stringAttribute(node, "source") ?? "" };
    case "nidoHtml":
      return { type: "html", source: stringAttribute(node, "source") ?? "" };
    default:
      return null;
  }
}

type Piece = { marks: readonly Mark[]; inline: EditInline };

/**
 * A paragraph's or heading's content as inline content. The editor holds marks as a flat set on
 * each piece of text. This nests them, a mark that runs on longer going outside, so `***x***` comes
 * back the same whichever way round the editor holds bold and italic.
 */
export function editInline(node: ProseMirrorNode): EditInline[] {
  const pieces: Piece[] = [];
  node.forEach((child) => {
    const inline = inlinePiece(child);
    if (inline === null) return;
    const marks = child.marks.filter((mark) => wrapped(mark, []) !== null);
    pieces.push({ marks, inline });
  });

  const root: EditInline[] = [];
  const open: { mark: Mark; children: EditInline[] }[] = [];
  const childrenNow = () => open[open.length - 1]?.children ?? root;
  /** How many pieces from `start` on carry `mark`. */
  const reach = (mark: Mark, start: number) => {
    let end = start;
    while (end < pieces.length && mark.isInSet(pieces[end]!.marks)) end++;
    return end - start;
  };
  pieces.forEach((piece, index) => {
    const ends = open.findIndex(({ mark }) => !mark.isInSet(piece.marks));
    if (ends >= 0) open.length = ends;
    const starting = piece.marks
      .filter((mark) => !open.some((entry) => entry.mark.eq(mark)))
      .map((mark) => ({ mark, reach: reach(mark, index) }))
      .sort((left, right) => right.reach - left.reach);
    for (const { mark } of starting) {
      const children: EditInline[] = [];
      const wrapper = wrapped(mark, children);
      if (wrapper === null) continue;
      childrenNow().push(wrapper);
      open.push({ mark, children });
    }
    const siblings = childrenNow();
    const last = siblings[siblings.length - 1];
    if (last?.type === "text" && piece.inline.type === "text") last.value += piece.inline.value;
    else siblings.push(piece.inline);
  });
  return root;
}

/**
 * Inline content with each line break, and each line ending inside text, turned into a space,
 * because a heading can't hold either.
 */
function withoutBreaks(items: EditInline[]): EditInline[] {
  const result: EditInline[] = [];
  for (const item of items) {
    const next: EditInline =
      item.type === "break"
        ? { type: "text", value: " " }
        : item.type === "text"
          ? { type: "text", value: item.value.replace(/\r?\n/gu, " ") }
          : item.type === "emphasis" ||
              item.type === "strong" ||
              item.type === "underline" ||
              item.type === "strike" ||
              item.type === "link"
            ? { ...item, children: withoutBreaks(item.children) }
            : item;
    const last = result[result.length - 1];
    if (last?.type === "text" && next.type === "text") last.value += next.value;
    else result.push(next);
  }
  return result;
}

function headingDepth(level: unknown): HeadingDepth {
  switch (level) {
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
      return level;
    default:
      return 1;
  }
}

/** A callout's title as inline content, on one line; empty when it has none. */
function calloutTitle(node: ProseMirrorNode): EditInline[] {
  const first = node.firstChild;
  return first?.type.name === "calloutTitle" ? withoutBreaks(editInline(first)) : [];
}

/**
 * A block's own content as a save sends it, without the blocks inside it. Null for a block a save
 * sends as it was read, and for a table, whose cells `tableData` (`table-edit-data.ts`) sends.
 */
export function editBlockData(node: ProseMirrorNode): EditBlockData | null {
  switch (node.type.name) {
    case "paragraph":
      return { type: "paragraph", inline: editInline(node) };
    case "heading":
      return {
        type: "heading",
        depth: headingDepth(node.attrs.level),
        inline: withoutBreaks(editInline(node)),
      };
    case "bulletList":
      return { type: "list", ordered: false, start: null };
    case "orderedList": {
      const start: unknown = node.attrs.start;
      return { type: "list", ordered: true, start: typeof start === "number" ? start : null };
    }
    case "listItem": {
      const checked: unknown = node.attrs.checked;
      return {
        type: "list-item",
        checked: typeof checked === "boolean" ? checked : null,
        inline: node.firstChild === null ? [] : editInline(node.firstChild),
      };
    }
    case "blockquote":
      return { type: "quote" };
    case "callout":
      return {
        type: "callout",
        kind: stringAttribute(node, "kind") ?? "note",
        title: calloutTitle(node),
      };
    case "colonFence": {
      const argument: unknown = node.attrs.argument;
      return {
        type: "colon-fence",
        name: stringAttribute(node, "name") ?? "",
        argument: typeof argument === "string" && argument !== "" ? argument : null,
      };
    }
    case "nidoCode":
      return {
        type: "code",
        lang: stringAttribute(node, "language"),
        text: node.textContent,
      };
    case "horizontalRule":
      return { type: "thematic-break" };
    case "opaque":
      return { type: "source", text: node.textContent, name: stringAttribute(node, "name") };
    default:
      return null;
  }
}
