/** Adds moved blocks to the end of another page's text. Reads and writes no file. */

import type { PageBlock, PageEdit } from "../content-contract.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { fitToPlace, frontAt } from "../page-edit/block-place.js";
import { isOrdered } from "../page-edit/block-writer.js";
import { blockEnd, isTight, startListShape } from "../page-edit/edit-region.js";
import {
  contentIndent,
  itemMarker,
  ItemNumberTooLarge,
  markerOf,
  markerStart,
  remarked,
} from "../page-edit/list-items.js";
import { readDocument, type StartDocument } from "../page-edit/start-document.js";
import {
  definitionsIn,
  labelsFor,
  labelsInNote,
  labelsWritten,
  withLabels,
  type Definition,
} from "./definitions.js";
import { withPlainReferences } from "./plain-references.js";
import type { TakenRun } from "./taken-run.js";

/**
 * Rename conflicting labels and append only the definitions the destination lacks.
 * To check how the new blocks should read, parse them with the definitions they
 * reuse from the destination too. Without those definitions, links can read as text.
 */
function textFor(target: StartDocument, taken: TakenRun, parser: MarkdownSourceParser) {
  const defined = definitionsIn(target);
  const before = readDocument(taken.text, parser);
  const own = new Set([
    ...taken.definitions.map(({ label }) => label),
    ...definitionsIn(before).keys(),
  ]);
  const written = new Set([
    ...labelsWritten(before, []),
    ...taken.definitions.flatMap(labelsInNote),
  ]);
  const onlyThere = [...written].filter((label) => defined.has(label) && !own.has(label));
  const run = withPlainReferences(taken, new Set(onlyThere), parser);

  // A definition inside a moved block, such as a callout's own footnote, can conflict too.
  const inside = [...definitionsIn(readDocument(run.text, parser)).values()].filter(
    ({ label }) => !run.definitions.some((definition) => definition.label === label),
  );
  // Keep existing `[label]` text on the destination page from becoming a link unless the definition
  // moves on its own.
  const used = new Set([...written, ...inside.map(({ label }) => label)]);
  const writtenThere = labelsWritten(target, []);
  const plainThere = new Set(
    [...writtenThere].filter((label) => !defined.has(label) && used.has(label)),
  );
  const { renamed, repeated } = labelsFor([...run.definitions, ...inside], defined, plainThere, [
    ...written,
    ...writtenThere,
  ]);
  const added = run.definitions.filter(({ label }) => !repeated.has(label));
  const there = run.definitions.filter(({ label }) => repeated.has(label));
  const write = (definitions: Definition[]) => {
    const text = [run.text, ...definitions.map((definition) => definition.text)]
      .filter((each) => each !== "")
      .join("\n\n");
    const written = readDocument(text, parser);
    return renamed.size === 0 ? written : readDocument(withLabels(written, renamed), parser);
  };
  const document = write(added);
  const read = there.length === 0 ? document.blocks : write([...added, ...there]).blocks;
  return { added: document, read: read.slice(0, read.length - there.length) };
}

/** The destination's final list and the incoming first list, if they can merge. */
function joiningLists(target: StartDocument, added: StartDocument) {
  const above = target.blocks.at(-1);
  const below = added.blocks[0];
  if (above?.data.type !== "list" || below?.data.type !== "list") return null;
  return above.data.ordered === below.data.ordered ? { above, below } : null;
}

/** Append the items from `below` to the list `above` at the end of `target`. */
function withItems(
  target: StartDocument,
  above: PageBlock,
  added: StartDocument,
  below: PageBlock,
): string {
  const { text } = target;
  const shape = startListShape(above, text)!;
  const end = blockEnd(text, above);
  const lastItem = above.children[above.children.length - 1]!;
  const lastMarker = markerStart(text, lastItem);
  const prefix = frontAt(text, lastMarker);
  const lastLine = text.slice(lastMarker).split("\n", 1)[0]!;
  let number = markerOf(lastLine)?.number ?? 0;
  let indent = contentIndent(lastLine);
  const separator = shape.tight && isTight(added.text, below.children) ? "\n" : "\n\n";
  const written = below.children.map((item, index) => {
    number += 1;
    const marker = isOrdered(shape.marker) ? itemMarker(shape.marker, number) : shape.marker;
    const start = markerStart(added.text, item);
    const lines = remarked(added.text.slice(start, item.range.end), marker);
    // Keep the destination list's ID. Give the incoming list's ID to its first item if that item
    // has no ID.
    const id = item.id ?? (index === 0 ? below.id : null);
    const comment = id === null ? "" : `${" ".repeat(indent)}<!-- nido:block-id=${id} -->\n`;
    indent = contentIndent(lines.split("\n", 1)[0]!);
    return comment + lines;
  });
  const items = prefix + fitToPlace(written.join(separator), prefix);
  const lineBreak = /\r\n/u.test(text) ? "\r\n" : "\n";
  return text.slice(0, end) + (separator + items).replaceAll("\n", lineBreak) + text.slice(end);
}

/** `target` with `text` after its last block, or null when the edit can't be written. */
function withBlocks(target: StartDocument, text: string, parser: MarkdownSourceParser) {
  const at = target.blocks.length;
  const edit: PageEdit = {
    parent: null,
    from: at,
    to: at,
    blocks: [{ kind: "exact", text, front: "" }],
  };
  const result = applyPageEdits(target.text, [edit], { parser });
  return result.ok ? result.text : null;
}

/** Text split around `[label]` when the page defines the label reads the same in one piece. */
function joinedText(items: unknown[]): unknown[] {
  const joined: unknown[] = [];
  for (const item of items) {
    const last = joined.at(-1);
    if (isText(item) && isText(last)) joined[joined.length - 1] = textItem(last.value + item.value);
    else joined.push(isText(item) ? textItem(item.value) : item);
  }
  return joined;
}

/** A reference keeps the quote marks of the lines it wraps onto; other text doesn't. */
const textItem = (value: string) => ({ type: "text", value: value.replace(/\n[ \t>]*/gu, "\n") });

const isText = (item: unknown): item is { type: "text"; value: string } =>
  typeof item === "object" &&
  item !== null &&
  "type" in item &&
  item.type === "text" &&
  "value" in item &&
  typeof item.value === "string";

const PLACE = new Set(["range", "byteRange", "contentRange", "anchor", "marker", "start", "key"]);

/**
 * What a block itself says, without its children, positions, anchors, list markers or line-ending
 * differences.
 */
export function ownContent({ data }: PageBlock): unknown {
  const json = JSON.stringify(data, (key, value: unknown) => {
    if (PLACE.has(key)) return undefined;
    if (Array.isArray(value)) return joinedText(value);
    return typeof value === "string" ? value.replace(/\r\n?/gu, "\n") : value;
  });
  return JSON.parse(json);
}

/** What a block and its children say, for comparing. */
const saying = (block: PageBlock): unknown => [ownContent(block), block.children.map(saying)];

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/**
 * Return null if appending the blocks changes how they parse, for example after an unclosed code
 * fence. Merge compatible lists at the join. Bullets and to-dos can share a list.
 */
export function addToEnd(
  targetText: string,
  run: TakenRun,
  parser: MarkdownSourceParser,
): string | null {
  const target = readDocument(targetText, parser);
  const { added, read } = textFor(target, run, parser);
  const lists = joiningLists(target, added);
  let text: string | null;
  if (lists === null) text = withBlocks(target, added.text, parser);
  else {
    try {
      text = withItems(target, lists.above, added, lists.below);
    } catch (error) {
      if (error instanceof ItemNumberTooLarge) return null;
      throw error;
    }
    const rest = added.text.slice(blockEnd(added.text, lists.below)).replace(/^\n+/u, "");
    if (rest !== "") text = withBlocks(readDocument(text, parser), rest, parser);
  }
  if (text === null) return null;

  const before = target.blocks.map(saying);
  const after = read.map(saying);
  const items = (block: PageBlock) => block.children.map(saying);
  const blocks = readDocument(text, parser).blocks;
  if (lists === null) return same(blocks.map(saying), [...before, ...after]) ? text : null;
  const joined = blocks[before.length - 1];
  const reads =
    joined !== undefined &&
    same(items(joined), [...items(lists.above), ...items(read[0]!)]) &&
    same(blocks.toSpliced(before.length - 1, 1).map(saying), [
      ...before.slice(0, -1),
      ...after.slice(1),
    ]);
  return reads ? text : null;
}
