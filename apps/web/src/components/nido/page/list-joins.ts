import type { Attrs, Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Transform, type Mapping } from "@tiptap/pm/transform";
import { isEmptyParagraph, isList, isListItem, stringAttribute } from "./tiptap-to-page-blocks";

/**
 * Touching lists with the same marker are one list in the file, so the editor joins them in the
 * same step: undo then puts back what stood between them. A list the editor made has no marker
 * until Core picks one, so it isn't joined yet.
 */

/** Whether `left` and its next sibling `right` are lists the file reads as one. */
function joinable(left: ProseMirrorNode, right: ProseMirrorNode): boolean {
  if (!isList(left) || !isList(right)) return false;
  const marker = stringAttribute(left, "marker");
  return marker !== null && marker === stringAttribute(right, "marker") && left.type === right.type;
}

/** When appending a list, give its key and ID to its first item unless that item already has an ID. */
export function itemsWithId(list: ProseMirrorNode): readonly ProseMirrorNode[] {
  const [first, ...rest] = list.children;
  const { key, blockId } = list.attrs;
  if (first === undefined || !stringAttribute(list, "blockId")) return list.children;
  if (stringAttribute(first, "blockId")) return list.children;
  return [first.type.create({ ...first.attrs, key, blockId }, first.children), ...rest];
}

/** Collect IDs that separate adjacent lists with the same marker in the saved Markdown. */
function partedLists(doc: ProseMirrorNode): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node, _position, parent, index) => {
    const id = stringAttribute(node, "blockId");
    if (parent === null || index === 0 || id === null) return !node.isTextblock;
    if (joinable(parent.child(index - 1), node)) ids.add(id);
    return !node.isTextblock;
  });
  return ids;
}

/**
 * Join adjacent lists with the same marker in and around the edited range.
 * Keep lists separate if an ID line already separated them before the edit.
 * The lower list's ID goes to its first item.
 */
export function joinTouchingLists(
  transaction: Transform,
  from: number,
  to: number,
  before: ProseMirrorNode | null = null,
): void {
  const { doc } = transaction;
  // Read only when a list with an ID may join, since this runs on every change.
  let parted: Set<string> | null = null;
  const starts: number[] = [];
  doc.nodesBetween(
    Math.max(0, from - 1),
    Math.min(doc.content.size, to + 1),
    (node, position, parent, index) => {
      const next =
        parent !== null && index + 1 < parent.childCount ? parent.child(index + 1) : null;
      if (next !== null && joinable(node, next)) {
        const id = stringAttribute(next, "blockId");
        if (id !== null && before !== null) parted ??= partedLists(before);
        if (id === null || !parted?.has(id)) starts.push(position);
      }
      return true;
    },
  );
  // From the end, so each join leaves the places of those before it as they were.
  for (const start of starts.sort((a, b) => b - a)) {
    const list = transaction.doc.nodeAt(start);
    if (list === null) continue;
    const place = start + list.nodeSize;
    const first = transaction.doc.nodeAt(place + 1);
    const lower = transaction.doc.nodeAt(place);
    const [named] = lower === null ? [] : itemsWithId(lower);
    if (named !== undefined && named !== first) {
      for (const name of ["key", "blockId"]) {
        transaction.setNodeAttribute(place + 1, name, named.attrs[name]);
      }
    }
    transaction.join(place);
  }
}

/**
 * In Markdown, an ID above the first item belongs to the list. If the new first item has an ID, move
 * its key and ID to the list, replacing the previous pair. That pair goes to the item that was first
 * in `before`, or to the text it became, unless it was deleted or has an ID. `mapping` leads from
 * `before` to the transaction's document.
 */
export function liftFirstIds(
  transaction: Transform,
  from: number,
  to: number,
  before: ProseMirrorNode,
  mapping: Mapping,
): void {
  const { doc } = transaction;
  const replaced: Attrs[] = [];
  const setPair = (position: number, { key, blockId }: Attrs) => {
    transaction.setNodeAttribute(position, "key", key);
    transaction.setNodeAttribute(position, "blockId", blockId);
  };
  const start = Math.max(0, from - 1);
  doc.nodesBetween(start, Math.min(doc.content.size, to + 1), (node, position) => {
    const first = node.firstChild;
    if (!isList(node) || first === null || !stringAttribute(first, "blockId")) return true;
    if (stringAttribute(node, "blockId")) replaced.push(node.attrs);
    setPair(position, first.attrs);
    transaction.setNodeAttribute(position + 1, "blockId", null);
    return true;
  });
  for (const pair of replaced) {
    const item = firstItemNow(transaction.doc, before, mapping, pair.blockId);
    if (item === null) continue;
    // The first item of another list leaves the ID to that list.
    const $item = transaction.doc.resolve(item);
    const at = isList($item.parent) && $item.index() === 0 ? $item.before() : item;
    if (!stringAttribute(transaction.doc.nodeAt(at)!, "blockId")) setPair(at, pair);
  }
}

/**
 * Where the first item of the list with `blockId` in `before` is in `doc`, or the text it became.
 * Null if it's gone, or if a block still has that ID.
 */
function firstItemNow(
  doc: ProseMirrorNode,
  before: ProseMirrorNode,
  mapping: Mapping,
  blockId: unknown,
): number | null {
  let text: number | null = null;
  let key: string | null = null;
  before.descendants((node, position) => {
    if (!isList(node) || node.attrs.blockId !== blockId) return;
    // In the first item's text, past where the list, the item and the text start.
    text = position + 3;
    key = node.firstChild === null ? null : stringAttribute(node.firstChild, "key");
  });
  if (text === null) return null;

  let held = false;
  let found: number | null = null;
  doc.descendants((node, position) => {
    held ||= node.attrs.blockId === blockId;
    if (key !== null && !isList(node) && node.attrs.key === key) found ??= position;
  });
  if (held) return null;
  if (found !== null) return found;
  const { pos, deleted } = mapping.mapResult(text);
  const $text = doc.resolve(pos);
  if (deleted || !$text.parent.isTextblock) return null;
  const inItem = isListItem($text.node(-1));
  if (inItem && $text.index(-1) > 0) return null;
  const at = $text.before(inItem ? -1 : undefined);
  return "blockId" in (doc.nodeAt(at)?.attrs ?? {}) ? at : null;
}

/**
 * The places between two lists `listsAsWritten` joins: from the first list's end to the second's
 * start, in document order.
 */
function gapsIn(
  doc: ProseMirrorNode,
  counts: (paragraph: ProseMirrorNode) => boolean,
): { from: number; to: number }[] {
  const gaps: { from: number; to: number }[] = [];
  const visit = (node: ProseMirrorNode, contentStart: number) => {
    /** The last list here and where it ends, while only paragraphs left out follow it. */
    let last: { list: ProseMirrorNode; end: number } | null = null;
    node.forEach((child, offset) => {
      const position = contentStart + offset;
      if (last !== null && isList(child) && joinable(last.list, child) && position > last.end) {
        gaps.push({ from: last.end, to: position });
      }
      if (isList(child)) last = { list: child, end: position + child.nodeSize };
      else if (!isEmptyParagraph(child) || counts(child)) last = null;
      if (!child.isTextblock && !child.isLeaf) visit(child, position + 1);
    });
  };
  visit(doc, 0);
  return gaps;
}

/**
 * `doc` as the file reads it: lists with the same marker are joined across the empty paragraphs a
 * save leaves out, such as the one Enter twice leaves inside a list. `counts` says which empty
 * paragraphs a save does send.
 */
export function listsAsWritten(
  doc: ProseMirrorNode,
  counts: (paragraph: ProseMirrorNode) => boolean,
): ProseMirrorNode {
  const transform = new Transform(doc);
  // From the end, so each join leaves the places of those before it as they were.
  for (const { from, to } of gapsIn(doc, counts).reverse()) transform.delete(from, to).join(from);
  return transform.doc;
}
