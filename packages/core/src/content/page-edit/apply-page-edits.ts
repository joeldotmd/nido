/** Applies edits and renumbers affected lists in memory. The caller writes the file. */

import type {
  EditBlock,
  EditBlockData,
  EditInline,
  EditRefusal,
  EditRefusalReason,
  PageBlock,
  PageEdit,
} from "../content-contract.js";
import { frontmatterBounds } from "../frontmatter-bounds.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { readsAsOtherThanNamedBlock } from "../page-blocks.js";
import { textWithoutContainers } from "../container-text.js";
import { withoutPlace } from "./block-place.js";
import { inlineText, sourceText, withLineFeeds, type BlockWriterContext } from "./block-writer.js";
import {
  calloutMark,
  calloutOpening,
  fenceColons,
  mostBodyColons,
  mostColons,
  namedBlockOpening,
  openingRest,
  sourceFence,
} from "./callout-text.js";
import {
  blockEnd,
  editId,
  groupRegion,
  startListShape,
  type EditGroup,
  type RegionPoint,
  type TextRegion,
} from "./edit-region.js";
import {
  blockReadings,
  editReading,
  retakeStretches,
  type BlockReading,
  type ExactCell,
  type RetakeStretch,
} from "./edit-reading.js";
import { ItemNumberTooLarge, markerStart, MAX_ITEM_NUMBER } from "./list-items.js";
import { numberingRegions, type NumberPoint } from "./list-numbers.js";
import { NIDO_MARKDOWN_STYLE, type MarkdownStyle } from "./markdown-style.js";
import {
  editedTableLines,
  editedTableText,
  firstLineExtra,
  KeptCellChanged,
  tableEditProblem,
  withoutFilledCells,
} from "../tables/table-edit.js";
import { strayCells } from "../tables/table-source.js";
import { apartFromText } from "../tables/wiki-table-source.js";
import { childrenOf, isWithin, readDocument, type StartDocument } from "./start-document.js";

export type { RetakeStretch, TextRegion };

export type { EditRefusal, EditRefusalReason } from "../content-contract.js";

export type PageEditResult =
  /** `strayCellsDropped`: stray empty cells left out of the tables the edits rewrote. */
  | { ok: true; text: string; retake: RetakeStretch[]; strayCellsDropped: number }
  /** Nothing is written. Every edit that can't be saved is named. */
  | { ok: false; refused: EditRefusal[] };

export type ApplyPageEditsOptions = {
  parser: MarkdownSourceParser;
  style?: MarkdownStyle;
  /**
   * On by default: an edited table is written lined up. Off, only its changed cells change, each
   * in the room it had.
   */
  tableColumnPadding?: boolean;
};

/** Where an edit may write new blocks; a list item only in a list. */
const WRITABLE = new Set<EditBlockData["type"]>([
  "paragraph",
  "heading",
  "quote",
  "code",
  "thematic-break",
  "list",
  "table",
  "callout",
  "colon-fence",
  "source",
]);

/** Blocks that hold blocks an edit can change: a named block's body, but never its first line. */
const PARENT_TYPES = new Set(["list", "list-item", "quote", "callout", "colon-fence"]);

/** A callout's kind: letters, digits and `_`, as `[!KIND]` and `{kind}` read it. */
const CALLOUT_KIND = /^\w+$/u;

/** A named block's name: no `}`, space or line break, as `:::{name}` reads it. */
const BLOCK_NAME = /^[^}\s]+$/u;

class Refused extends Error {
  constructor(
    readonly reason: EditRefusalReason,
    message: string,
  ) {
    super(message);
  }
}

function hasLineInText(items: EditInline[]): boolean {
  return items.some((item) => {
    switch (item.type) {
      case "break":
        return true;
      case "text":
      case "code":
        return item.value.includes("\n");
      case "emphasis":
      case "strong":
      case "strike":
      case "underline":
      case "link":
        return hasLineInText(item.children);
      default:
        return false;
    }
  });
}

/** Checks one edit against the start document; throws `Refused`. */
function checkEdit(edit: PageEdit, document: StartDocument): void {
  const parent = edit.parent === null ? null : document.byKey.get(edit.parent);
  if (parent === undefined)
    throw new Refused("malformed", `No block ${edit.parent} to edit inside.`);
  if (parent !== null && !PARENT_TYPES.has(parent.data.type)) {
    throw new Refused("malformed", `Block ${parent.key} can't hold blocks.`);
  }
  const children = childrenOf(document, edit.parent);
  const { from, to } = edit;
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from > to ||
    to > children.length
  ) {
    throw new Refused(
      "malformed",
      `The run ${from} to ${to} isn't inside ${edit.parent ?? "the page"}.`,
    );
  }
  const run = children.slice(from, to).map((child) => child.key);
  // Keeping a block uses everything inside it. Continuing one uses only the block itself, so its
  // blocks can still be kept.
  const kept: string[] = [];
  const continued: string[] = [];
  const use = (key: string, keep: boolean): void => {
    if (!run.some((root) => isWithin(key, root))) {
      throw new Refused("malformed", `Block ${key} isn't in the edited run.`);
    }
    const twice = keep
      ? kept.some((other) => isWithin(key, other) || isWithin(other, key)) ||
        continued.some((other) => isWithin(other, key))
      : continued.includes(key) || kept.some((other) => isWithin(key, other));
    if (twice) throw new Refused("malformed", `Block ${key} is used twice.`);
    (keep ? kept : continued).push(key);
  };
  const checkBlock = (block: EditBlock, inList: boolean): void => {
    switch (block.kind) {
      case "keep": {
        use(block.key, true);
        const isItem = document.byKey.get(block.key)?.data.type === "list-item";
        if (isItem !== inList) throw new Refused("malformed", listMismatch(inList));
        return;
      }
      case "exact":
        if (inList) throw new Refused("malformed", listMismatch(inList));
        return;
      case "new": {
        const type = block.data.type;
        if ((type === "list-item") !== inList) throw new Refused("malformed", listMismatch(inList));
        if (type !== "list-item" && !WRITABLE.has(type)) {
          throw new Refused("cannot-write", `A ${type} can't be written yet.`);
        }
        if (block.continues !== null) use(block.continues, false);
        if (block.data.type === "table") {
          const continued = block.continues === null ? null : document.byKey.get(block.continues)!;
          const start = continued && { block: continued, parts: document.tableParts(continued) };
          const problem = tableEditProblem(block.data, block.children.length, start);
          if (problem !== null) throw new Refused(problem.reason, problem.message);
        }
        if (block.data.type === "heading" && hasLineInText(block.data.inline)) {
          throw new Refused("malformed", "A heading can't hold a line break.");
        }
        if (block.data.type === "callout") {
          if (!CALLOUT_KIND.test(block.data.kind)) {
            throw new Refused("malformed", "A callout's kind is letters and digits.");
          }
          if (hasLineInText(block.data.title)) {
            throw new Refused("malformed", "A callout's title can't hold a line break.");
          }
        }
        if (block.data.type === "colon-fence") {
          if (!BLOCK_NAME.test(block.data.name)) {
            throw new Refused("malformed", "A named block's name has no spaces or braces.");
          }
          if (readsAsOtherThanNamedBlock(block.data.name)) {
            throw new Refused(
              "malformed",
              `A block named ${block.data.name} reads as a callout or as its source, not a named block.`,
            );
          }
          if (block.data.argument !== null && /[\r\n]/u.test(block.data.argument)) {
            throw new Refused("malformed", "A named block's argument can't hold a line break.");
          }
          if (block.data.argument !== null && block.data.argument.trim() === "") {
            throw new Refused("malformed", "A named block with no argument sends null.");
          }
        }
        if (block.data.type === "source" && block.data.name !== null) {
          const continued = block.continues === null ? null : document.byKey.get(block.continues);
          const fence = continued ? sourceFence(document.text, continued) : null;
          if (fence === null) {
            throw new Refused(
              "malformed",
              "A name is sent only for a block that continues a code block or a closed fence shown as its source.",
            );
          }
          if (!BLOCK_NAME.test(block.data.name)) {
            throw new Refused("malformed", "A fence's name has no spaces or braces.");
          }
          // A code block's text gets as many colons around it as it needs.
          const fromCode = continued?.data.type === "code";
          if (
            !fromCode &&
            mostBodyColons(block.data.text, fence.tightQuote) >= /^:*/u.exec(fence.first)![0].length
          ) {
            throw new Refused(
              "changes-other-text",
              "A line of colons in the body would end the fence.",
            );
          }
        }
        if (block.data.type === "code" && block.data.lang === null && block.continues !== null) {
          // Without a language, the rest of the first line would read as one: it can't be kept.
          if (openingRest(document.text, document.byKey.get(block.continues)!) !== null) {
            throw new Refused(
              "malformed",
              "A code block keeps the rest of its first line only after a language.",
            );
          }
        }
        if (type === "list" && block.children.length === 0) {
          throw new Refused("malformed", "A list keeps an item.");
        }
        if (type === "list") checkFirstItem(block.children[0], document);
        else if (
          type !== "quote" &&
          type !== "callout" &&
          type !== "colon-fence" &&
          type !== "list-item" &&
          block.children.length > 0
        ) {
          throw new Refused("malformed", `A ${type} can't hold blocks.`);
        }
        block.children.forEach((child) => checkBlock(child, type === "list"));
        return;
      }
    }
  };
  const inList = parent?.data.type === "list";
  edit.blocks.forEach((block) => checkBlock(block, inList));
  if (from === 0) checkListStart(parent, to, edit.blocks, document);
  const itemWithText = parent?.data.type === "list-item" && parent.data.inline.length > 0;
  // A callout or a named block takes blocks in its body; a quote with none doesn't yet.
  const body =
    parent !== null &&
    (calloutOpening(document.text, parent) !== null ||
      namedBlockOpening(document.text, parent) !== null);
  if (
    parent !== null &&
    children.length === 0 &&
    edit.blocks.length > 0 &&
    !itemWithText &&
    !body
  ) {
    throw new Refused("cannot-write", `Blocks can't be added to an empty ${parent.data.type} yet.`);
  }
}

function listMismatch(inList: boolean): string {
  return inList ? "A list holds only list items." : "A list item goes only in a list.";
}

/** An ID comment above a list's first item would belong to the list. */
function checkFirstItem(item: EditBlock | undefined, document: StartDocument): void {
  if (item !== undefined && editId(item, document) !== null) {
    throw new Refused("cannot-write", "A list item with a block ID can't be first in its list.");
  }
}

/**
 * A list must keep at least one item, and its first item can't have a block ID: the ID comment
 * would belong to the list.
 */
function checkListStart(
  parent: PageBlock | null,
  to: number,
  blocks: EditBlock[],
  document: StartDocument,
): void {
  if (parent?.data.type !== "list") return;
  const next = parent.children[to];
  if (blocks.length > 0) checkFirstItem(blocks[0], document);
  else if (next === undefined) throw new Refused("malformed", "A list keeps an item.");
  else checkFirstItem({ kind: "keep", key: next.key }, document);
}

/** How deep a parent is: 0 for the top level, 1 for a top-level list or quote, and so on. */
function depthOf(parent: string | null): number {
  return parent === null ? 0 : parent.split(".").length;
}

/**
 * Report the later edit for overlaps, edits inside replaced ranges, or duplicate insertion points.
 * Process deeper groups first so inner appends stay inside their containers.
 */
function groupEdits(
  edits: { index: number; edit: PageEdit }[],
  document: StartDocument,
  refused: EditRefusal[],
): EditGroup[] {
  const accepted: { index: number; edit: PageEdit }[] = [];
  for (const entry of edits) {
    const clash = accepted.find((other) => clashes(entry.edit, other.edit, document));
    if (clash === undefined) accepted.push(entry);
    else
      refused.push({
        edit: entry.index,
        reason: "malformed",
        message: `It overlaps edit ${clash.index}.`,
      });
  }
  const ordered = [...accepted].sort(
    (left, right) =>
      depthOf(right.edit.parent) - depthOf(left.edit.parent) ||
      (left.edit.parent ?? "").localeCompare(right.edit.parent ?? "") ||
      left.edit.from - right.edit.from,
  );
  const groups: EditGroup[] = [];
  for (const { index, edit } of ordered) {
    const last = groups[groups.length - 1];
    if (last && last.parent === edit.parent && last.to === edit.from) {
      last.members.push(index);
      last.to = edit.to;
      last.blocks = [...last.blocks, ...edit.blocks];
    } else {
      groups.push({
        members: [index],
        parent: edit.parent,
        from: edit.from,
        to: edit.to,
        blocks: edit.blocks,
      });
    }
  }
  // Recheck adjacent edits together because individually valid deletions can empty a list.
  return groups.filter((group) => {
    if (group.members.length === 1 || group.from > 0 || group.parent === null) return true;
    try {
      checkListStart(document.byKey.get(group.parent) ?? null, group.to, group.blocks, document);
      return true;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      for (const edit of group.members) {
        refused.push({ edit, reason: error.reason, message: error.message });
      }
      return false;
    }
  });
}

function clashes(edit: PageEdit, other: PageEdit, document: StartDocument): boolean {
  const insideRun = (inner: PageEdit, outer: PageEdit) =>
    inner.parent !== null &&
    childrenOf(document, outer.parent)
      .slice(outer.from, outer.to)
      .some((child) => isWithin(inner.parent!, child.key));
  if (insideRun(edit, other) || insideRun(other, edit)) return true;
  if (edit.parent !== other.parent) return false;
  if (edit.from < other.to && other.from < edit.to) return true;
  // Runs may touch only when both replace something, so where each goes is clear.
  const touching = edit.from === other.to || other.from === edit.to;
  return touching && (edit.from === edit.to || other.from === other.to);
}

/**
 * At the same offset, an insert goes before a range that starts there. Inserts at one offset keep
 * the order set by `inWritingOrder`.
 */
function inTextOrder(regions: TextRegion[]): TextRegion[] {
  return [...regions].sort(
    (left, right) => left.start - right.start || left.end - left.start - (right.end - right.start),
  );
}

/**
 * When inserts share an offset at the start of a list or quote, write the outermost one first.
 * Otherwise a paragraph above a list can become part of its first item. At the end, write the
 * innermost insert first so the last item stays ahead of the paragraph below.
 */
function inWritingOrder(
  regions: TextRegion[],
  groups: EditGroup[],
  document: StartDocument,
): TextRegion[] {
  const rank = (index: number) => {
    const group = groups[index]!;
    const depth = depthOf(group.parent);
    return group.from < childrenOf(document, group.parent).length ? depth : -depth;
  };
  return regions
    .map((region, index) => ({ region, rank: rank(index) }))
    .sort((left, right) => left.rank - right.rank)
    .map(({ region }) => region);
}

/** Whether `after` is `before` with only the regions replaced, every other byte the same. */
export function checkBytes(before: string, after: string, regions: TextRegion[]): boolean {
  let read = 0;
  let written = 0;
  for (const region of inTextOrder(regions)) {
    if (region.start < read) return false;
    const gap = before.slice(read, region.start);
    if (after.slice(written, written + gap.length) !== gap) return false;
    written += gap.length + region.text.length;
    read = region.end;
  }
  return (
    after.slice(written) === before.slice(read) && after.length - written === before.length - read
  );
}

function splice(text: string, regions: TextRegion[]): string {
  let result = "";
  let read = 0;
  for (const region of inTextOrder(regions)) {
    result += text.slice(read, region.start) + region.text;
    read = region.end;
  }
  return result + text.slice(read);
}

/** What the editor expects each block to read as once the edits are in. */
function expectedReadings(
  document: StartDocument,
  groups: EditGroup[],
  parser: MarkdownSourceParser,
): BlockReading[] {
  const start = new Map<string, BlockReading>();
  const index = (blocks: PageBlock[], readings: BlockReading[]): void =>
    blocks.forEach((block, position) => {
      start.set(block.key, readings[position]!);
      index(block.children, readings[position]!.children);
    });
  const readings = blockReadings(document.blocks, document.text);
  index(document.blocks, readings);
  /** A cell's exact text read as the only cell of a table, as it will read in the file. */
  const exactCell: ExactCell = (text) => {
    const source = `| ${text} |\n| --- |\n`;
    const [table] = readDocument(source, parser).blocks;
    const inline = table?.data.type === "table" ? table.data.rows[0]?.[0] : undefined;
    return inline === undefined ? null : { inline, source };
  };
  const blockReading = (block: EditBlock): BlockReading[] => {
    switch (block.kind) {
      case "keep":
        return [start.get(block.key)!];
      case "exact": {
        const text = withoutPlace(withLineFeeds(block.text), block.front);
        const exact = readDocument(text, parser);
        return blockReadings(exact.blocks, exact.text);
      }
      case "new": {
        const id =
          block.continues === null ? null : (document.byKey.get(block.continues)?.id ?? null);
        const continued = block.continues === null ? null : document.byKey.get(block.continues);
        const start = continued ? { data: continued.data, source: document.text } : null;
        // A source block reads as the whole text written, its fence's lines included.
        const data =
          block.data.type === "source"
            ? {
                ...block.data,
                text: sourceText(
                  block.data,
                  continued ? sourceFence(document.text, continued) : null,
                ),
                name: null,
              }
            : block.data;
        return [
          {
            own: editReading(data, id, start, exactCell),
            children: block.children.flatMap(blockReading),
          },
        ];
      }
    }
  };
  const level = (parent: string | null, blocks: PageBlock[]): BlockReading[] => {
    const own = groups.filter((group) => group.parent === parent).sort((a, b) => b.from - a.from);
    const result: BlockReading[][] = blocks.map((block) => [
      { own: start.get(block.key)!.own, children: level(block.key, block.children) },
    ]);
    for (const group of own) {
      result.splice(group.from, group.to - group.from, group.blocks.flatMap(blockReading));
    }
    return result.flat();
  };
  return level(null, document.blocks);
}

/** The line break the file uses: the first one in it, else `\n`. */
function lineBreakOf(text: string): string {
  const at = text.indexOf("\n");
  return at > 0 && text[at - 1] === "\r" ? "\r\n" : "\n";
}

/** The edits with each table's filled-out cells taken back out (`withoutFilledCells`). */
export function withoutFilledTableCells(edits: PageEdit[], document: StartDocument): PageEdit[] {
  const withoutFilled = (block: EditBlock): EditBlock => {
    if (block.kind !== "new") return block;
    const children = block.children.map(withoutFilled);
    const start = block.continues === null ? undefined : document.byKey.get(block.continues);
    const parts = start?.data.type === "table" ? document.tableParts(start) : null;
    if (block.data.type !== "table" || parts === null) return { ...block, children };
    return { ...block, children, data: withoutFilledCells(block.data, parts) };
  };
  return edits.map((edit) => ({ ...edit, blocks: edit.blocks.map(withoutFilled) }));
}

/**
 * Pass `text` without its BOM. The edits' keys and positions must come from reading that same
 * text. Returns the edited text, or the edits that can't be saved.
 */
export function applyPageEdits(
  text: string,
  edits: PageEdit[],
  options: ApplyPageEditsOptions,
): PageEditResult {
  const document = readDocument(text, options.parser);
  const refused: EditRefusal[] = [];
  const checked: { index: number; edit: PageEdit }[] = [];
  for (const [index, edit] of withoutFilledTableCells(edits, document).entries()) {
    try {
      checkEdit(edit, document);
      checked.push({ index, edit });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      refused.push({ edit: index, reason: error.reason, message: error.message });
    }
  }
  const groups = groupEdits(checked, document, refused);
  if (refused.length > 0) return refusal(refused);

  const lineBreak = lineBreakOf(text);
  const padding = options.tableColumnPadding ?? true;
  /** How the one block `source` reads as was written, by `opening`; null when it isn't one block. */
  const readAlone = <T>(
    source: { text: string; front: string },
    opening: (text: string, block: PageBlock) => T | null,
  ): T | null => {
    const alone = withoutPlace(source.text, source.front);
    const [only, ...more] = childrenOf(readDocument(alone, options.parser), null);
    return only === undefined || more.length > 0 ? null : opening(alone, only);
  };
  const writer: BlockWriterContext = {
    style: options.style ?? NIDO_MARKDOWN_STYLE,
    keptText: (key) => {
      const block = document.byKey.get(key)!;
      const range = { start: block.range.start, end: blockEnd(text, block) };
      return withLineFeeds(textWithoutContainers(text, range));
    },
    idComment: (key) => {
      const block = document.byKey.get(key)!;
      if (block.id === null) return null;
      const lineEnd = text.indexOf("\n", block.range.start);
      return text.slice(block.range.start, lineEnd < 0 ? undefined : lineEnd).replace(/\r$/u, "");
    },
    listShape: (key) => startListShape(document.byKey.get(key)!, text),
    keptItem: (key) => {
      const item = document.byKey.get(key)!;
      const marker = markerStart(text, item);
      const body = withLineFeeds(
        textWithoutContainers(text, { start: marker, end: blockEnd(text, item) }),
      );
      return { comment: writer.idComment(key), body };
    },
    tableLines: (block) => {
      if (block.data.type !== "table") throw new Error("Not a table.");
      // A new table continues nothing, and keeps no cells.
      const start = block.continues === null ? null : document.byKey.get(block.continues)!;
      const parts = start === null ? null : document.tableParts(start);
      return editedTableLines(block.data, parts, writer.style, padding);
    },
    calloutOpening: (key) => calloutOpening(text, document.byKey.get(key)!),
    calloutReadFrom: (source) => readAlone(source, calloutOpening),
    namedBlockOpening: (key) => namedBlockOpening(text, document.byKey.get(key)!),
    namedBlockReadFrom: (source) => readAlone(source, namedBlockOpening),
    sourceFence: (key) => sourceFence(text, document.byKey.get(key)!),
    openingRest: (key) => openingRest(text, document.byKey.get(key)!),
  };
  /** The edits of the groups that would number a list past what Markdown reads as a list. */
  const tooLarge = (indexes: number[]) =>
    refusal(
      indexes.flatMap((index) =>
        groups[index]!.members.map((edit): EditRefusal => ({
          edit,
          reason: "cannot-write",
          message: `A numbered list can't count past ${MAX_ITEM_NUMBER}.`,
        })),
      ),
    );
  const overflowing: number[] = [];
  const keptCellsChanged: number[] = [];
  const fencesTooLong: number[] = [];
  const regions = groups.map((group, index) => {
    try {
      const table = tableRegion(group, document, writer.style, padding);
      if (table !== null) return table;
      const firstLine = calloutLineRegion(group, document, writer);
      if (firstLine !== null) return firstLine;
      const region = groupRegion(group, groups, document, writer);
      if (mostColons(region.text) >= fewestColonsAround(group.parent, document)) {
        fencesTooLong.push(index);
      }
      return { ...region, text: region.text.replaceAll("\n", lineBreak) };
    } catch (error) {
      if (error instanceof KeptCellChanged) keptCellsChanged.push(index);
      else if (error instanceof ItemNumberTooLarge) overflowing.push(index);
      else throw error;
      return { start: 0, end: 0, text: "", points: [] };
    }
  });
  if (overflowing.length > 0) return tooLarge(overflowing);
  if (fencesTooLong.length > 0) {
    return refusal(
      fencesTooLong.flatMap((index) =>
        groups[index]!.members.map((edit): EditRefusal => ({
          edit,
          reason: "changes-other-text",
          message: "A fence inside a named block or callout needs fewer colons than it has.",
        })),
      ),
    );
  }
  const changesOtherText = () =>
    refusal(
      groups.flatMap((group) =>
        group.members.map((edit): EditRefusal => ({
          edit,
          reason: "changes-other-text",
          message: "Writing it would change text outside the edit.",
        })),
      ),
    );
  if (keptCellsChanged.length > 0) {
    return refusal(
      keptCellsChanged.flatMap((index) =>
        groups[index]!.members.map((edit): EditRefusal => ({
          edit,
          reason: "changes-other-text",
          message: "Writing the table would change a cell nobody edited.",
        })),
      ),
    );
  }
  const ordered = inWritingOrder(regions, groups, document);
  let after = splice(text, ordered);
  if (!checkBytes(text, after, ordered)) return changesOtherText();
  // `***` is as long as `---`, so the numbering points below still hold.
  after = dividerOffFirstLine(document, after);
  let written = readDocument(after, options.parser);
  const points = numberPoints(regions);
  if (points.length > 0) {
    // The numbers and the indent of renumbered items are all the numbering may change.
    let numbering: TextRegion[];
    try {
      numbering = numberingRegions(after, written.blocks, points);
    } catch (error) {
      if (!(error instanceof ItemNumberTooLarge)) throw error;
      return tooLarge(error.groups);
    }
    if (numbering.length > 0) {
      const numbered = splice(after, numbering);
      if (!checkBytes(after, numbered, numbering)) return changesOtherText();
      after = numbered;
      written = readDocument(after, options.parser);
    }
  }
  const expected = expectedReadings(document, groups, options.parser);
  return {
    ok: true,
    text: after,
    retake: retakeStretches(expected, written.blocks, after),
    strayCellsDropped: strayCellsIn(checked, document),
  };
}

/** The stray empty cells of every start table the edits rewrite, which the writing leaves out. */
function strayCellsIn(edits: { edit: PageEdit }[], document: StartDocument): number {
  let count = 0;
  const visit = (blocks: EditBlock[]) => {
    for (const block of blocks) {
      if (block.kind !== "new") continue;
      if (block.data.type === "table" && block.continues !== null) {
        const parts = document.tableParts(document.byKey.get(block.continues)!);
        if (parts !== null) count += strayCells(parts);
      }
      visit(block.children);
    }
  };
  for (const { edit } of edits) visit(edit.blocks);
  return count;
}

/**
 * Rewrites one table in place, keeping each line's front and line ending so nothing around it
 * moves. Returns null for any other group, which is written as blocks.
 */
function tableRegion(
  group: EditGroup,
  document: StartDocument,
  style: MarkdownStyle,
  padding: boolean,
): (TextRegion & { points: RegionPoint[] }) | null {
  const [block, ...rest] = group.blocks;
  if (rest.length > 0 || group.to !== group.from + 1) return null;
  if (block?.kind !== "new" || block.data.type !== "table") return null;
  const start = childrenOf(document, group.parent)[group.from]!;
  if (block.continues !== start.key) return null;
  const parts = document.tableParts(start)!;
  const range = start.contentRange;
  const lineStart = document.text.lastIndexOf("\n", range.start - 1) + 1;
  // What stands before the table on its first line: an indent, a list marker, quote marks.
  const opening = document.text.slice(lineStart, range.start);
  const text = editedTableText(block.data, parts, style, padding, opening);
  if (parts.fromWiki) return { ...apartFromText(document.text, range, text, parts), points: [] };
  // Lined up, what stands before the first line past the container's front goes.
  const extra = padding ? firstLineExtra(parts, opening) : 0;
  return { start: range.start - extra, end: range.end, text, points: [] };
}

/**
 * When only a callout's kind or title changes, rewrites just its first line, so the body and a
 * fence's option lines keep their bytes. Returns null for any other group.
 */
function calloutLineRegion(
  group: EditGroup,
  document: StartDocument,
  writer: BlockWriterContext,
): (TextRegion & { points: RegionPoint[] }) | null {
  const [block, ...rest] = group.blocks;
  if (rest.length > 0 || group.to !== group.from + 1) return null;
  if (block?.kind !== "new" || block.data.type !== "callout") return null;
  const start = childrenOf(document, group.parent)[group.from]!;
  if (block.continues !== start.key) return null;
  const keepsBody =
    block.children.length === start.children.length &&
    block.children.every(
      (child, at) => child.kind === "keep" && child.key === start.children[at]!.key,
    );
  const opening = calloutOpening(document.text, start);
  if (!keepsBody || opening === null) return null;
  const title = inlineText(block.data.title, writer.style);
  return {
    start: opening.markStart,
    end: opening.lineEnd,
    text: calloutMark(block.data.kind, title, opening),
    points: [],
  };
}

/**
 * Nested fences need fewer colons than every enclosing fence. Infinity means there's no enclosing
 * fence.
 */
function fewestColonsAround(parent: string | null, document: StartDocument): number {
  let fewest = Infinity;
  const parts = parent === null ? [] : parent.split(".");
  for (let length = parts.length; length > 0; length--) {
    const block = document.byKey.get(parts.slice(0, length).join("."));
    const colons = block === undefined ? null : fenceColons(document.text, block);
    if (colons !== null) fewest = Math.min(fewest, colons.length);
  }
  return fewest;
}

/** A first line that opens frontmatter: `---`, then only spaces. */
const FRONTMATTER_OPENING = /^---[ \t]*(?=\r?\n|$)/u;

/**
 * A save can leave a divider on the first line of a file without frontmatter, or add a `---` line
 * that closes one already there. Either would read as frontmatter, so the divider is written as
 * `***`. This is the one place a save changes bytes outside its edits.
 */
function dividerOffFirstLine(start: StartDocument, written: string): string {
  if (start.bodyStart > 0 || !FRONTMATTER_OPENING.test(written)) return written;
  const putThere = !FRONTMATTER_OPENING.test(start.text);
  if (!putThere && frontmatterBounds(written) === null) return written;
  return `***${written.slice(3)}`;
}

/** The numbering points of the regions, as offsets in the text they write. */
function numberPoints(regions: (TextRegion & { points: RegionPoint[] })[]): NumberPoint[] {
  const before = (offset: number, self: TextRegion | null) =>
    regions
      .filter((region) => region !== self && region.end <= offset)
      .reduce((sum, region) => sum + region.text.length - (region.end - region.start), 0);
  return regions.flatMap((region, group) =>
    region.points.map((point): NumberPoint => {
      if (point.old !== null) {
        const at = point.old + before(point.old, null);
        return { from: at, to: at, base: point.base, group };
      }
      const start = region.start + before(region.start, region);
      return { from: start, to: start + region.text.length, base: point.base, group };
    }),
  );
}

function refusal(refused: EditRefusal[]): PageEditResult {
  return { ok: false, refused: [...refused].sort((left, right) => left.edit - right.edit) };
}
