import { schemeLinkTarget } from "@nido/core/markdown-reader";
import {
  DOMParser,
  Fragment,
  Slice,
  type Attrs,
  type Mark,
  type Node as ProseMirrorNode,
  type ParseOptions,
  type ResolvedPos,
  type Schema,
  type TagParseRule,
} from "@tiptap/pm/model";
import { markdownToPasteContent } from "./markdown-paste";
import { fencedText } from "./page-edits";
import { stringAttribute } from "./tiptap-to-page-blocks";

/**
 * What a paste brings into a Page: what a Page can edit as real blocks and marks, anything else as
 * plain text, every word kept. Pasted blocks are new: they carry no key, ID or range of the Page
 * they came from. HTML is read by `pasteParser`, and plain text as Markdown (`markdown-paste.ts`)
 * unless the paste asks for it as it is. All of it goes through `pastable` before it goes in.
 */

/** The blocks a paste keeps as they are. */
const KEPT_BLOCKS = new Set([
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "taskList",
  "listItem",
  "taskItem",
  "blockquote",
  "nidoCode",
  "horizontalRule",
]);

/**
 * The marks a paste keeps as they are. A link is checked first (`keptLink`) and its words lose
 * underline (`keptMarks`). Text marked to be written as written is read again (`writtenText`).
 */
const KEPT_MARKS = new Set(["bold", "italic", "underline", "strike", "code"]);

/** What a Page's blocks carry about where they are in its file, which a pasted block doesn't have. */
const PAGE_ATTRIBUTES = ["key", "blockId", "range", "exact", "front", "marker", "anchor"];

/** The language a web page's code block names, as `language-ts` or `lang-ts` on it or its code. */
function languageOf(element: HTMLElement): string | null {
  for (const at of [element, element.querySelector("code")]) {
    const name = [...(at?.classList ?? [])].find((name) => /^lang(uage)?-/u.test(name));
    if (name !== undefined) return name.replace(/^lang(uage)?-/u, "");
  }
  return null;
}

/**
 * How pasted HTML is read: by the Page's own rules first, which read another Page's copy, then by
 * rules for a web page's links, code blocks and images, which the Page's own don't take.
 */
export function pasteParser(schema: Schema): DOMParser {
  const elsewhere: TagParseRule[] = [
    {
      tag: "a[href]",
      mark: "nidoLink",
      getAttrs: (element) => ({
        kind: "external",
        href: element.getAttribute("href"),
        title: element.getAttribute("title"),
      }),
    },
    {
      tag: "pre",
      node: "nidoCode",
      preserveWhitespace: "full",
      getAttrs: (element) => ({ language: languageOf(element) }),
    },
    {
      tag: "img",
      node: "nidoImage",
      getAttrs: (element) => ({ alt: element.getAttribute("alt") }),
    },
  ];
  const parser = new DOMParser(schema, [...DOMParser.fromSchema(schema).rules, ...elsewhere]);
  // A cell's paragraphs, lists or other blocks are read as its lines, so the cell stays one cell.
  const cell = (type: "tableCell" | "tableHeader"): TagParseRule => ({
    tag: type === "tableCell" ? "td" : "th",
    node: type,
    getAttrs: (element) => ({ align: element.style.textAlign || null }),
    getContent: (element) => Fragment.from(paragraphOf(schema, cellLine(parser.parse(element)))),
  });
  return new SpreadParser(schema, [cell("tableCell"), cell("tableHeader"), ...parser.rules]);
}

/**
 * A parser that first lays each pasted table out as a file's table, which has no spanning cells
 * (`laidOut`).
 */
class SpreadParser extends DOMParser {
  override parse(dom: Node, options?: ParseOptions): ProseMirrorNode {
    return super.parse(laidOut(dom), options);
  }

  override parseSlice(dom: Node, options?: ParseOptions): Slice {
    return super.parseSlice(laidOut(dom), options);
  }
}

/**
 * A copy of `dom` with each table laid out as a browser shows it. Its first header rows go first
 * and its first footer rows last. A cell that spans columns or rows gets an empty cell in each
 * other place it covers, so the cells after or under it stay in their own columns. A span past the
 * table's last column, or its section's last row, adds none.
 */
function laidOut(dom: Node): Node {
  if (!(dom instanceof Element || dom instanceof DocumentFragment)) return dom;
  if (dom.querySelector("table") === null) return dom;
  const copy = dom.cloneNode(true);
  if (!(copy instanceof Element || copy instanceof DocumentFragment)) return dom;
  for (const table of copy.querySelectorAll("table")) {
    const sections = [...table.children].filter((child) =>
      ["thead", "tbody", "tfoot"].includes(child.localName),
    );
    // Only the first header and footer sections move in browser layout. Later ones stay in document
    // order.
    const head = sections.find((section) => section.localName === "thead");
    const first = [...table.children].find((child) =>
      ["thead", "tbody", "tfoot", "tr"].includes(child.localName),
    );
    if (head !== undefined && first !== undefined) table.insertBefore(head, first);
    const foot = sections.find((section) => section.localName === "tfoot");
    if (foot !== undefined) table.append(foot);
    const groups = [table, ...sections].map((group) =>
      [...group.children].filter((child) => child.localName === "tr"),
    );
    // Each row's places: the cell that starts there, or the tag of the cell spanning it.
    const grid = new Map<Element, (Element | string)[]>();
    for (const rows of groups) {
      rows.forEach((row, index) => {
        const places = grid.get(row) ?? [];
        grid.set(row, places);
        let column = 0;
        for (const cell of [...row.children]) {
          if (cell.localName !== "td" && cell.localName !== "th") continue;
          while (places[column] !== undefined) column++;
          const columns = spanOf(cell, "colspan", 1, 1000);
          const rest = rows.length - index;
          const down = Math.min(spanOf(cell, "rowspan", 0, 65534) || rest, rest);
          cell.removeAttribute("colspan");
          cell.removeAttribute("rowspan");
          for (let below = 0; below < down; below++) {
            const under = rows[index + below]!;
            const taken = grid.get(under) ?? [];
            grid.set(under, taken);
            for (let across = 0; across < columns; across++) {
              taken[column + across] = below === 0 && across === 0 ? cell : cell.localName;
            }
          }
          column += columns;
        }
      });
    }
    // As wide as the last column a cell starts in.
    let width = 0;
    for (const places of grid.values()) {
      places.forEach((place, column) => {
        if (typeof place !== "string") width = Math.max(width, column + 1);
      });
    }
    for (const [row, places] of grid) {
      // A row's own cells can stop short of a place a cell above spans into: each gap is empty.
      const cells = Array.from(places.slice(0, width), (place = "td") =>
        typeof place === "string" ? row.ownerDocument.createElement(place) : place,
      );
      for (const cell of [...row.children]) {
        if (cell.localName === "td" || cell.localName === "th") cell.remove();
      }
      row.append(...cells);
    }
  }
  return copy;
}

/** A cell's span, as a browser reads it: a whole number from `least` to `most`, else 1. */
function spanOf(cell: Element, name: string, least: number, most: number): number {
  const span = Number.parseInt(cell.getAttribute(name) ?? "", 10);
  return Number.isNaN(span) || span < least ? 1 : Math.min(span, most);
}

/**
 * Pasted plain text as it is, every character kept: a paragraph between blank lines, with its line
 * breaks in it and the marks of the place it goes to.
 */
export function plainSlice(text: string, $context: ResolvedPos): Slice {
  const { schema } = $context.doc.type;
  const marks = $context.marks();
  const paragraphs = text
    .replace(/\r\n?/gu, "\n")
    .split(/\n{2,}/u)
    .map((words) => paragraphOf(schema, textNode(schema, words, marks)));
  return Slice.maxOpen(Fragment.fromArray(paragraphs));
}

/**
 * Pasted plain text, read as Markdown, or kept as it is when the paste asks for that (`plain`, with
 * Shift held). In a code block ProseMirror pastes it as it is and never calls this.
 */
export function markdownSlice(text: string, $context: ResolvedPos, plain = false): Slice {
  const { schema } = $context.doc.type;
  const nodes = plain ? [] : markdownToPasteContent(text).map((json) => schema.nodeFromJSON(json));
  // Only spaces, which Markdown reads as nothing, are still pasted.
  if (nodes.length === 0) return plainSlice(text, $context);
  const [only] = nodes;
  if (nodes.length === 1 && only?.type.name === "paragraph") {
    // Words pasted inside a paragraph join it with the spaces at their ends, which Markdown drops.
    const before = /^[ \t]+/u.exec(text)?.[0] ?? "";
    const after = /[ \t]+$/u.exec(text)?.[0] ?? "";
    const spaced = Fragment.fromArray(textNode(schema, before, []))
      .append(only.content)
      .append(Fragment.fromArray(textNode(schema, after, [])));
    return Slice.maxOpen(Fragment.from(only.copy(spaced)));
  }
  return Slice.maxOpen(Fragment.fromArray(nodes));
}

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** A path in the app or on the Page: the only address a link from another Page shows as it came. */
const inApp = (value: unknown) =>
  typeof value === "string" && /^[/#]/u.test(value) && !value.startsWith("//") ? value : null;

/** Turn the full address Copy gives a page's link back into its path, or its `#…` on the page. */
function shownAddress({ attrs }: Mark): string | null {
  const address = textOf(attrs.href);
  const path = address.startsWith(`${location.origin}/`)
    ? address.slice(location.origin.length)
    : address;
  return inApp(attrs.kind === "fragment" ? path.slice(path.indexOf("#")) : path);
}

/**
 * A pasted link as the Page keeps it, or null for one it can't keep: one with no address, one that
 * would run code or open a file, or a path that isn't from a Page. A link from another Page keeps
 * its address and title as written, which a save writes back. It shows its target only while that's
 * a path in the app.
 */
function keptLink(mark: Mark): Mark | null {
  const { schema } = mark.type;
  const raw = textOf(mark.attrs.rawHref);
  const href = raw || textOf(mark.attrs.href);
  if (href === "") return null;
  const target = schemeLinkTarget(href);
  if (target === null) {
    if (raw === "") return null;
    return schema.mark("nidoLink", {
      kind: mark.attrs.kind === "external" ? "broken" : mark.attrs.kind,
      href: shownAddress(mark),
      route: inApp(mark.attrs.route),
      path: mark.attrs.path,
      itemId: mark.attrs.itemId,
      title: mark.attrs.title,
      rawHref: raw,
      rawTitle: mark.attrs.rawTitle,
    });
  }
  if (target.kind !== "external") return null;
  return schema.mark("nidoLink", {
    kind: "external",
    href: target.href,
    title: mark.attrs.title,
    ...(raw === "" ? {} : { rawHref: raw, rawTitle: mark.attrs.rawTitle }),
  });
}

function keptMarks(marks: readonly Mark[]): Mark[] {
  const kept = marks.flatMap((mark) => {
    if (KEPT_MARKS.has(mark.type.name)) return [mark];
    if (mark.type.name !== "nidoLink") return [];
    const link = keptLink(mark);
    return link === null ? [] : [link];
  });
  // Word processors copy a link's own line as an underlined style on it or its words.
  return kept.some((mark) => mark.type.name === "nidoLink")
    ? kept.filter((mark) => mark.type.name !== "underline")
    : kept;
}

/** `value` as text with `marks`, nothing when it's empty, which the editor can't hold. */
function textNode(schema: Schema, value: string, marks: readonly Mark[]): ProseMirrorNode[] {
  return value === "" ? [] : [schema.text(value, marks)];
}

/**
 * HTML from any web page can claim to be a Page's own, so source text marked to be written as
 * written is read again as pasted Markdown is (`markdown-paste.ts`). It stays as written only where
 * that reading keeps it so. Anything else, such as a link that runs code, a heading or a block ID
 * comment, arrives as plain text, every character kept.
 */
function writtenText(schema: Schema, source: string, marks: readonly Mark[]): ProseMirrorNode[] {
  const around = keptMarks(marks);
  const [only, ...more] = markdownToPasteContent(source).map((json) => schema.nodeFromJSON(json));
  if (only?.type.name !== "paragraph" || more.length > 0 || only.textContent !== source) {
    return textNode(schema, source, around);
  }
  const nodes: ProseMirrorNode[] = [];
  only.content.forEach((node) =>
    nodes.push(node.mark(around.reduce((set, mark) => mark.addToSet(set), node.marks))),
  );
  return nodes;
}

/** Inline content as a paste keeps it. In a heading, which holds one line, a line break is a space. */
function keptInline(content: Fragment, heading: boolean): ProseMirrorNode[] {
  const nodes: ProseMirrorNode[] = [];
  content.forEach((node) => {
    const { schema } = node.type;
    switch (node.type.name) {
      case "text":
        if (node.marks.some((mark) => mark.type.name === "nidoWritten")) {
          nodes.push(...writtenText(schema, node.text ?? "", node.marks));
        } else nodes.push(...textNode(schema, node.text ?? "", keptMarks(node.marks)));
        return;
      case "hardBreak":
        nodes.push(...(heading ? textNode(schema, " ", keptMarks(node.marks)) : [node.mark([])]));
        return;
      case "nidoWikiLink":
        nodes.push(...writtenText(schema, textOf(node.attrs.source), node.marks));
        return;
      case "nidoImage": {
        const source = textOf(node.attrs.source);
        if (source !== "") nodes.push(...writtenText(schema, source, node.marks));
        else nodes.push(...textNode(schema, textOf(node.attrs.alt), keptMarks(node.marks)));
        return;
      }
      case "nidoHtml":
        nodes.push(...writtenText(schema, textOf(node.attrs.source), node.marks));
        return;
      default:
        nodes.push(...textNode(schema, node.textContent, keptMarks(node.marks)));
    }
  });
  return nodes;
}

/** A block's attributes without where it was in another Page's file. */
function newAttributes(node: ProseMirrorNode): Attrs {
  const attributes: Record<string, unknown> = { ...node.attrs };
  for (const name of PAGE_ATTRIBUTES) if (name in attributes) attributes[name] = null;
  return attributes;
}

const paragraphOf = (schema: Schema, content: ProseMirrorNode[]) =>
  schema.node("paragraph", null, content);

/**
 * A cell's words with their marks, as a cell in a file holds them: each of its blocks on a line of
 * its own, with a line break between them, and a list item's after a bullet.
 */
function cellLine(cell: ProseMirrorNode): ProseMirrorNode[] {
  const { schema } = cell.type;
  const nodes: ProseMirrorNode[] = [];
  cell.descendants((node, _pos, parent) => {
    if (!node.isTextblock) return true;
    const line = keptInline(node.content, false);
    if (line.length === 0) return false;
    if (nodes.length > 0) nodes.push(schema.nodes.hardBreak!.create());
    const item = parent?.type.name === "listItem" || parent?.type.name === "taskItem";
    if (item && parent?.firstChild === node) nodes.push(schema.text("\u2022 "));
    for (const inline of line) {
      // Lines of code are one text with line breaks in it: each line break is one in the cell.
      const parts = inline.isText ? (inline.text ?? "").split(/\r\n?|\n/u) : [];
      if (parts.length < 2) nodes.push(inline);
      else
        parts.forEach((part, index) => {
          if (index > 0) nodes.push(schema.nodes.hardBreak!.create());
          if (part !== "") nodes.push(schema.text(part, inline.marks));
        });
    }
    return false;
  });
  return nodes;
}

/** Each row of a pasted table or row: each cell's line and its alignment. */
function cellsOf(table: ProseMirrorNode): { line: ProseMirrorNode[]; align: unknown }[][] {
  const rows: { line: ProseMirrorNode[]; align: unknown }[][] = [];
  table.descendants((row) => {
    if (row.type.name !== "tableRow") return true;
    const cells: { line: ProseMirrorNode[]; align: unknown }[] = [];
    row.forEach((cell) => cells.push({ line: cellLine(cell), align: cell.attrs.align }));
    if (cells.length > 0) rows.push(cells);
    return false;
  });
  return rows;
}

/**
 * A pasted table as a new one: its first row is the header and every row is as wide as the widest.
 * A column keeps an alignment only where every cell in it has it, the header too, as a copy from a
 * Page or a Markdown table does. Null for one cell, or none, which arrives as its words.
 */
function keptTable(table: ProseMirrorNode): ProseMirrorNode | null {
  const { schema } = table.type;
  const rows = cellsOf(table);
  const width = Math.max(0, ...rows.map((cells) => cells.length));
  if (rows.length === 0 || (rows.length === 1 && width === 1)) return null;
  const align = Array.from({ length: width }, (_, column) => {
    const first = rows[0]![column]?.align;
    return typeof first === "string" && rows.every((cells) => cells[column]?.align === first)
      ? first
      : null;
  });
  return schema.nodes.table!.create(
    null,
    rows.map((cells, index) =>
      schema.nodes.tableRow!.create(
        null,
        align.map((alignment, column) =>
          (index === 0 ? schema.nodes.tableHeader! : schema.nodes.tableCell!).create(
            { align: alignment },
            paragraphOf(schema, cells[column]?.line ?? []),
          ),
        ),
      ),
    ),
  );
}

/** A pasted table or row as a new table; one cell as a paragraph of its words. */
function tableKept(table: ProseMirrorNode): ProseMirrorNode[] {
  const kept = keptTable(table);
  if (kept !== null) return [kept];
  const [only] = cellsOf(table);
  return only === undefined ? [] : [paragraphOf(table.type.schema, only[0]?.line ?? [])];
}

/** A pasted block as the Page keeps it: itself, new; or its words as paragraphs and blocks. */
function keptBlock(node: ProseMirrorNode): ProseMirrorNode[] {
  const { schema } = node.type;
  const name = node.type.name;
  if (KEPT_BLOCKS.has(name)) {
    const content = node.isTextblock
      ? keptInline(node.content, name === "heading")
      : keptBlocks(node.content);
    return [node.type.create(newAttributes(node), content)];
  }
  switch (name) {
    case "table":
      return tableKept(node);
    case "tableRow":
      return tableKept(schema.node("table", null, node));
    case "opaque": {
      // Its text as a paragraph, without the place's marks. A closed fence also gets its first and
      // closing lines as read. One switched from code was never read, so its lines have its name
      // only.
      const name = stringAttribute(node, "name");
      const exact = stringAttribute(node, "exact") ?? `:::{${name}}\n:::`;
      const text = name === null ? node.textContent : fencedText(node.textContent, exact, name);
      return [paragraphOf(schema, textNode(schema, text, []))];
    }
    case "colonFence": {
      const argument = textOf(node.attrs.argument);
      const title = argument === "" ? [] : [paragraphOf(schema, textNode(schema, argument, []))];
      return [...title, ...keptBlocks(node.content)];
    }
    default:
      // A callout's title, or a block a paste doesn't keep, is a paragraph; a callout or a cell
      // gives its blocks.
      if (node.isTextblock) return [paragraphOf(schema, keptInline(node.content, false))];
      if (node.isInline) return [paragraphOf(schema, keptInline(Fragment.from(node), false))];
      return keptBlocks(node.content);
  }
}

function keptBlocks(content: Fragment): ProseMirrorNode[] {
  const blocks: ProseMirrorNode[] = [];
  content.forEach((node) => blocks.push(...keptBlock(node)));
  return blocks;
}

/** A node's words, for a paste the editor couldn't take as blocks: as paragraphs, none lost. */
function asParagraphs(fragment: Fragment, schema: Schema): Fragment {
  const text = fragment.textBetween(0, fragment.size, "\n\n", " ");
  const paragraphs = text
    .split("\n\n")
    .filter((words) => words !== "")
    .map((words) => paragraphOf(schema, [schema.text(words)]));
  return Fragment.fromArray(paragraphs);
}

/** Inline content on one line: a line break, as a node or in text, is a space. */
function oneLine(content: Fragment): Fragment {
  const nodes: ProseMirrorNode[] = [];
  content.forEach((node) => {
    const { schema } = node.type;
    if (node.type.name === "hardBreak") nodes.push(schema.text(" ", node.marks));
    else if (node.isText)
      nodes.push(schema.text((node.text ?? "").replace(/\r\n?|\n/gu, " "), node.marks));
    else nodes.push(node);
  });
  return Fragment.fromArray(nodes);
}

/** `content` with the words that join the block a paste goes into, `depth` blocks in, on one line. */
function firstOnOneLine(content: Fragment, depth: number): Fragment {
  const first = content.firstChild;
  if (depth === 0 || first === null) return oneLine(content);
  return content.replaceChild(0, first.copy(firstOnOneLine(first.content, depth - 1)));
}

/**
 * `slice` as a Page keeps it (see the top of this file). Words pasted inside a block still join it:
 * the slice stays as open as it was, as far as what's kept allows. Words that join a heading
 * (`intoHeading`), which holds one line, are put on one line.
 */
export function pastable(slice: Slice, schema: Schema, intoHeading = false): Slice {
  if (slice.size === 0) return slice;
  const cell = oneCell(slice.content);
  // One cell's words join the text where they go, as words copied from a paragraph do.
  if (cell !== null) {
    const words = Fragment.fromArray(cell);
    return new Slice(intoHeading ? oneLine(words) : words, 0, 0);
  }
  const inline = slice.content.firstChild?.isInline === true;
  let content: Fragment;
  try {
    content = Fragment.fromArray(
      inline ? keptInline(slice.content, false) : keptBlocks(slice.content),
    );
    content.forEach((node) => node.check());
  } catch {
    content = asParagraphs(slice.content, schema);
  }
  const open = Slice.maxOpen(content);
  const openStart = Math.min(slice.openStart, open.openStart);
  const openEnd = Math.min(slice.openEnd, open.openEnd);
  if (intoHeading && (inline || openStart > 0)) content = firstOnOneLine(content, openStart);
  return new Slice(content, openStart, openEnd);
}

/** The words of `content` when it's one table of one cell, else null. */
function oneCell(content: Fragment): ProseMirrorNode[] | null {
  const only = content.childCount === 1 ? content.firstChild : null;
  if (only?.type.name !== "table") return null;
  const rows = cellsOf(only);
  return rows.length === 1 && rows[0]!.length === 1 ? rows[0]![0]!.line : null;
}

/**
 * The cells of a paste that's one table of more than one cell, kept as `pastable` keeps them: each
 * row's cells' words, the header row first. Null for anything else.
 */
export function pastedCells(slice: Slice, schema: Schema): Fragment[][] | null {
  const blocks: ProseMirrorNode[] = [];
  pastable(slice, schema).content.forEach((node) => {
    if (!(node.type.name === "paragraph" && node.content.size === 0)) blocks.push(node);
  });
  const [table] = blocks;
  if (blocks.length !== 1 || table?.type.name !== "table") return null;
  const rows: Fragment[][] = [];
  table.forEach((row) => {
    const cells: Fragment[] = [];
    row.forEach((cell) => cells.push(cell.firstChild?.content ?? Fragment.empty));
    rows.push(cells);
  });
  return rows;
}
