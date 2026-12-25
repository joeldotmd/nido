import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { isEmptyParagraph, isList, stringAttribute, WRITTEN_BOX } from "./tiptap-to-page-blocks";

/**
 * Touching lists with the same marker are one list in the file, so the editor joins them in the
 * same step: undo then puts back what stood between them. A list the editor made has no marker
 * until Core picks one, so it isn't joined yet.
 */

const TASKS = "taskList";
const BULLETS = "bulletList";

/** Whether `left` and its next sibling `right` are lists the file reads as one. */
function joinable(left: ProseMirrorNode, right: ProseMirrorNode): boolean {
  if (!isList(left) || !isList(right)) return false;
  const marker = stringAttribute(left, "marker");
  if (marker === null || marker !== stringAttribute(right, "marker")) return false;
  const types = new Set([left.type.name, right.type.name]);
  return types.size === 1 || (types.has(TASKS) && types.has(BULLETS));
}

/**
 * Turns a to-do list into bullets whose items show their boxes as text, as Core reads a list of
 * mixed items.
 */
function asBullets(list: ProseMirrorNode): ProseMirrorNode {
  const { schema } = list.type;
  const items: ProseMirrorNode[] = [];
  list.forEach((item) => {
    const box = item.attrs.checked === true ? "[x] " : "[ ] ";
    const [first, ...rest] = item.children;
    const text = first ? first.copy(Fragment.from(schema.text(box)).append(first.content)) : null;
    // The item keeps its key, ID and range; a list item has no `checked`, so that one drops.
    items.push(
      schema.nodes.listItem!.create({ ...item.attrs, box }, text ? [text, ...rest] : rest),
    );
  });
  return schema.nodes[BULLETS]!.create(list.attrs, items);
}

/** Joins the list at `start` with the one right after it, turning a to-do list into bullets first. */
function joinAt(transaction: Transform, start: number): void {
  const left = transaction.doc.nodeAt(start);
  if (!left) return;
  const right = transaction.doc.nodeAt(start + left.nodeSize);
  if (!right || !joinable(left, right)) return;
  const end = start + left.nodeSize;
  if (right.type.name === TASKS && left.type.name === BULLETS) {
    transaction.replaceWith(end, end + right.nodeSize, asBullets(right));
  }
  const joined = left.type.name === TASKS && right.type.name === BULLETS ? asBullets(left) : left;
  if (joined !== left) transaction.replaceWith(start, end, joined);
  transaction.join(start + joined.nodeSize);
}

/** Joins every two touching lists with the same marker around `from` to `to` of the document. */
export function joinTouchingLists(transaction: Transform, from: number, to: number): void {
  const { doc } = transaction;
  const starts: number[] = [];
  doc.nodesBetween(
    Math.max(0, from - 1),
    Math.min(doc.content.size, to + 1),
    (node, position, parent, index) => {
      const next =
        parent !== null && index + 1 < parent.childCount ? parent.child(index + 1) : null;
      if (next !== null && joinable(node, next)) starts.push(position);
      return true;
    },
  );
  // From the end, so each join leaves the places of those before it as they were.
  for (const start of starts.sort((a, b) => b - a)) joinAt(transaction, start);
}

/**
 * Whether the box a mixed list's item shows as text is ticked. Null when it shows none: a plain
 * item, or one whose text no longer starts with its box.
 */
function shownBox(item: ProseMirrorNode): boolean | null {
  if (item.type.name !== "listItem" || stringAttribute(item, "box") === null) return null;
  const head = item.firstChild?.firstChild;
  const box = head?.isText ? WRITTEN_BOX.exec(head.text ?? "") : null;
  return box === null ? null : box[1] !== " ";
}

/**
 * Turns an item that shows its box as text back into the to-do it is in the file, with the same
 * key, ID and range. Null when it shows no box.
 */
export function itemAsTask(item: ProseMirrorNode): ProseMirrorNode | null {
  const checked = shownBox(item);
  if (checked === null) return null;
  const [first, ...rest] = item.children;
  const box = WRITTEN_BOX.exec(first?.firstChild?.text ?? "")?.[0].length ?? 0;
  const text = first ? first.cut(box) : null;
  // A to-do has no `box`, so that one drops.
  return item.type.schema.nodes.taskItem!.create(
    { ...item.attrs, checked },
    text ? [text, ...rest] : rest,
  );
}

/** A bullet list whose items all show their boxes as text, as the to-do list the file holds. */
function asTasks(list: ProseMirrorNode): ProseMirrorNode | null {
  const items: ProseMirrorNode[] = [];
  list.forEach((item) => {
    const task = itemAsTask(item);
    if (task !== null) items.push(task);
  });
  if (items.length !== list.childCount) return null;
  return list.type.schema.nodes[TASKS]!.create(list.attrs, items);
}

/** Once the last plain item disappears, Markdown reads the remaining boxed items as tasks again. */
export function boxedListsAsTasks(transaction: Transform, from: number, to: number): void {
  const { doc } = transaction;
  const starts: number[] = [];
  doc.nodesBetween(Math.max(0, from - 1), Math.min(doc.content.size, to + 1), (node, position) => {
    if (node.type.name === BULLETS && node.childCount > 0 && asTasks(node) !== null) {
      starts.push(position);
    }
    return true;
  });
  // From the end, so a list inside another is made first and the outer one's start stays put.
  for (const start of starts.sort((a, b) => b - a)) {
    const list = transaction.doc.nodeAt(start);
    const tasks = list ? asTasks(list) : null;
    if (list && tasks) transaction.replaceWith(start, start + list.nodeSize, tasks);
  }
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
  // Recompute gaps after each join because converting tasks to bullets shifts item positions.
  for (let gaps = gapsIn(doc, counts); gaps.length > 0; gaps = gapsIn(transform.doc, counts)) {
    const { from, to } = gaps.reduce((latest, gap) => (gap.from > latest.from ? gap : latest));
    transform.delete(from, to);
    joinTouchingLists(transform, from, from);
  }
  return transform.doc;
}
