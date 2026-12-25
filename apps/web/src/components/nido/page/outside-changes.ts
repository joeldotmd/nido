import { Fragment, Mark, type Node as ProseMirrorNode, type ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { TableRowReport } from "@nido/core/content-contract";
import { LIST_TYPES } from "./page-schema";
import { keyOf } from "./tiptap-to-page-blocks";

/**
 * A change made elsewhere, put in place. Only the blocks that changed are replaced, a table row by
 * row, so the cursor and the undo steps of the blocks that stay are kept. Undo steps inside a
 * replaced block can't be placed any more and drop out. Each block that came in gets a soft
 * highlight (`.nido-outside-change` in `globals.css`) for `HIGHLIGHT_MS`.
 */

/** How long the highlight shows: at full strength for half of it, then fading. */
export const HIGHLIGHT_MS = 4000;

/** Attributes that follow a block's place in the file, not what it holds. */
const PLACE_ATTRIBUTES = new Set(["key", "range"]);

/** A table's text as read, which every change to its cells changes too, also follows its place. */
const TABLE_PLACE_ATTRIBUTES = new Set([...PLACE_ATTRIBUTES, "exact", "front"]);

/** The attributes of `node` that follow its place in the file, not what it holds. */
const placeAttributes = (node: ProseMirrorNode) =>
  node.type.name === "table" ? TABLE_PLACE_ATTRIBUTES : PLACE_ATTRIBUTES;

/**
 * Blocks whose children are compared one by one, so one item, paragraph or table row inside is
 * replaced alone.
 */
const OPENED = new Set([...LIST_TYPES, "blockquote", "listItem", "taskItem", "table"]);

/** List items: one whose own line changed is highlighted whole, its marker inside the tint. */
const ITEMS = new Set(["listItem", "taskItem"]);

/** Whether two values of an attribute are the same, as plain data. */
const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Whether `a` and `b` hold the same, all but their place in the file. */
function sameBlock(a: ProseMirrorNode, b: ProseMirrorNode): boolean {
  if (a.type !== b.type || !Mark.sameSet(a.marks, b.marks)) return false;
  if (a.isText) return a.text === b.text;
  for (const name of Object.keys(a.attrs)) {
    if (!PLACE_ATTRIBUTES.has(name) && !sameValue(a.attrs[name], b.attrs[name])) return false;
  }
  if (a.childCount !== b.childCount) return false;
  for (let index = 0; index < a.childCount; index++) {
    if (!sameBlock(a.child(index), b.child(index))) return false;
  }
  return true;
}

/** Whether `a` and `b` are the same kind of block, to compare inside. */
function sameShell(a: ProseMirrorNode, b: ProseMirrorNode): boolean {
  if (a.type !== b.type || !OPENED.has(a.type.name)) return false;
  const place = placeAttributes(a);
  return Object.keys(a.attrs).every(
    (name) => place.has(name) || sameValue(a.attrs[name], b.attrs[name]),
  );
}

/** The longest run of children that stay, as pairs of indexes; none when the two are too long. */
function staying(old: ProseMirrorNode[], next: ProseMirrorNode[]): [number, number][] {
  if (old.length * next.length > 40_000) return [];
  const longest: number[][] = Array.from({ length: old.length + 1 }, () =>
    new Array<number>(next.length + 1).fill(0),
  );
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      longest[i]![j] = sameBlock(old[i]!, next[j]!)
        ? longest[i + 1]![j + 1]! + 1
        : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < old.length && j < next.length) {
    if (sameBlock(old[i]!, next[j]!)) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (longest[i + 1]![j]! >= longest[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

type Change =
  | { at: number; to: number; nodes: ProseMirrorNode[]; nextAt: number }
  | { at: number; attribute: string; value: unknown };

const childrenOf = (node: ProseMirrorNode) => {
  const children: ProseMirrorNode[] = [];
  node.forEach((child) => children.push(child));
  return children;
};

/** Positions of each child of `node`, its content starting at `start`. */
function starts(children: ProseMirrorNode[], start: number): number[] {
  const found: number[] = [];
  let position = start;
  for (const child of children) {
    found.push(position);
    position += child.nodeSize;
  }
  found.push(position);
  return found;
}

/** The place attributes of `old` and every block in it, set to `next`'s. */
function placeAgain(old: ProseMirrorNode, next: ProseMirrorNode, at: number, changes: Change[]) {
  if (old.isText) return;
  for (const name of placeAttributes(old)) {
    if (name in old.attrs && !sameValue(old.attrs[name], next.attrs[name])) {
      changes.push({ at, attribute: name, value: next.attrs[name] });
    }
  }
  const oldStarts = starts(childrenOf(old), at + 1);
  old.forEach((child, _offset, index) =>
    placeAgain(child, next.child(index), oldStarts[index]!, changes),
  );
}

/**
 * Adds to `changes` what turns `old`'s content, starting at `oldStart`, into `next`'s, starting at
 * `nextStart`. `came` gets the new blocks' places in `next`'s document.
 */
function compare(
  old: ProseMirrorNode,
  next: ProseMirrorNode,
  oldStart: number,
  nextStart: number,
  changes: Change[],
  came: { at: number; node: ProseMirrorNode }[],
) {
  const oldChildren = childrenOf(old);
  const nextChildren = childrenOf(next);
  const oldAt = starts(oldChildren, oldStart);
  const nextAt = starts(nextChildren, nextStart);
  // The same blocks at the start and the end, then the longest run that stays between them.
  let head = 0;
  while (
    head < oldChildren.length &&
    head < nextChildren.length &&
    sameBlock(oldChildren[head]!, nextChildren[head]!)
  ) {
    head++;
  }
  let tail = 0;
  while (
    tail < oldChildren.length - head &&
    tail < nextChildren.length - head &&
    sameBlock(
      oldChildren[oldChildren.length - 1 - tail]!,
      nextChildren[nextChildren.length - 1 - tail]!,
    )
  ) {
    tail++;
  }
  const pairs: [number, number][] = [];
  for (let index = 0; index < head; index++) pairs.push([index, index]);
  for (const [i, j] of staying(
    oldChildren.slice(head, oldChildren.length - tail),
    nextChildren.slice(head, nextChildren.length - tail),
  )) {
    pairs.push([i + head, j + head]);
  }
  for (let index = tail; index > 0; index--) {
    pairs.push([oldChildren.length - index, nextChildren.length - index]);
  }
  pairs.push([oldChildren.length, nextChildren.length]);

  let i = 0;
  let j = 0;
  for (const [stayOld, stayNext] of pairs) {
    // The blocks between two that stay: a list or a quote facing one like it is compared inside;
    // the rest are replaced.
    let fromOld = i;
    let fromNext = j;
    const replace = (toOld: number, toNext: number) => {
      if (toOld === fromOld && toNext === fromNext) return;
      changes.push({
        at: oldAt[fromOld]!,
        to: oldAt[toOld]!,
        nodes: nextChildren.slice(fromNext, toNext),
        nextAt: nextAt[fromNext]!,
      });
      for (let index = fromNext; index < toNext; index++) {
        // An item whose own line came in is highlighted whole, with its marker. A bullet's or a
        // number's line over items of its own is highlighted alone (`globals.css` reaches it to the
        // marker).
        const ownLine = index === 0 && ITEMS.has(next.type.name);
        if (ownLine && (next.childCount === 1 || next.type.name === "taskItem")) {
          came.push({ at: nextStart - 1, node: next });
        } else {
          came.push({ at: nextAt[index]!, node: nextChildren[index]! });
        }
      }
    };
    for (let step = 0; i + step < stayOld && j + step < stayNext; step++) {
      const [o, n] = [i + step, j + step];
      if (!sameShell(oldChildren[o]!, nextChildren[n]!)) continue;
      replace(o, n);
      placeAgain(oldChildren[o]!.copy(Fragment.empty), nextChildren[n]!, oldAt[o]!, changes);
      compare(oldChildren[o]!, nextChildren[n]!, oldAt[o]! + 1, nextAt[n]! + 1, changes, came);
      fromOld = o + 1;
      fromNext = n + 1;
    }
    replace(stayOld, stayNext);
    if (stayOld < oldChildren.length) {
      placeAgain(oldChildren[stayOld]!, nextChildren[stayNext]!, oldAt[stayOld]!, changes);
    }
    i = stayOld + 1;
    j = stayNext + 1;
  }
}

/**
 * Makes `transaction`'s document `next`, replacing only the blocks that changed, and returns the
 * places in `next` of the blocks that came in. Blocks that stay keep their nodes, with keys and
 * ranges as `next` has them. A cursor in a replaced block goes into the block in its place, at its
 * offset. Null, with nothing done, when it can't be done in place.
 */
export function replaceChanged(transaction: Transaction, next: ProseMirrorNode): number[] | null {
  const changes: Change[] = [];
  const came: { at: number; node: ProseMirrorNode }[] = [];
  compare(transaction.doc, next, 0, 0, changes, came);
  const transform = new Transform(transaction.doc);
  // Work backward to preserve positions. At equal positions, update attributes before inserting
  // blocks.
  const order = (change: Change) => ("nodes" in change ? 1 : 0);
  for (const change of changes.sort((a, b) => b.at - a.at || order(a) - order(b))) {
    if ("nodes" in change) transform.replaceWith(change.at, change.to, change.nodes);
    else transform.setNodeAttribute(change.at, change.attribute, change.value);
  }
  if (!transform.doc.eq(next)) return null;
  const { selection } = transaction;
  for (const step of transform.steps) transaction.step(step);
  // A cursor in a block that was replaced goes back into the block in its place, at its offset.
  if (selection.empty && transaction.mapping.mapResult(selection.head).deleted) {
    transaction.setSelection(cursorInPlace(transaction.doc, selection.$head, changes));
  }
  return came.map(({ at }) => at);
}

/**
 * Where a cursor at `$head`, in a block that was replaced, goes in `doc`: into the block that took
 * its place, down the same way through lists and items, at its offset. Near there when nothing is
 * in that place any more.
 */
function cursorInPlace(doc: ProseMirrorNode, $head: ResolvedPos, changes: Change[]): Selection {
  const head = $head.pos;
  const replaced = changes.find(
    (change): change is Extract<Change, { nodes: ProseMirrorNode[] }> =>
      "nodes" in change && change.at < head && head < change.to,
  );
  if (replaced === undefined || replaced.nodes.length === 0) {
    return Selection.near(doc.resolve(Math.min(replaced?.nextAt ?? head, doc.content.size)));
  }
  const $at = $head.doc.resolve(replaced.at);
  const depth = $at.depth;
  const nodes = replaced.nodes;
  let index = Math.min($head.index(depth) - $at.index(depth), nodes.length - 1);
  let node = nodes[index]!;
  let position = replaced.nextAt;
  for (let before = 0; before < index; before++) position += nodes[before]!.nodeSize;
  for (
    let level = depth + 1;
    level < $head.depth && !node.isTextblock && node.childCount > 0;
    level++
  ) {
    index = Math.min($head.index(level), node.childCount - 1);
    position += 1;
    for (let before = 0; before < index; before++) position += node.child(before).nodeSize;
    node = node.child(index);
  }
  if (node.isTextblock) {
    return TextSelection.create(
      doc,
      position + 1 + Math.min($head.parentOffset, node.content.size),
    );
  }
  return Selection.near(doc.resolve(position + 1));
}

/** The places of the blocks in `doc` whose key is one of `keys`. */
export function blocksWithKeys(doc: ProseMirrorNode, keys: ReadonlySet<string>): number[] {
  const found: number[] = [];
  if (keys.size === 0) return found;
  doc.descendants((node, position) => {
    const key = node.isBlock ? keyOf(node) : null;
    if (key !== null && keys.has(key)) found.push(position);
    return true;
  });
  return found;
}

/** What a save's merge did to a table's rows, by the table's key: `MergeReport.tableRows`. */
export type TableRows = readonly { table: string; rows: readonly TableRowReport[] }[];

/**
 * The places in `doc` of rows a save merged row by row: `pairs` were kept both, theirs and mine;
 * `kept` stayed against an edit elsewhere. Tables and rows `doc` doesn't have are left out.
 */
export function rowsReported(
  doc: ProseMirrorNode,
  tableRows: TableRows,
): { pairs: { theirs: number[]; mine: number[] }[]; kept: number[] } {
  const pairs: { theirs: number[]; mine: number[] }[] = [];
  const kept: number[] = [];
  for (const { table, rows } of tableRows) {
    for (const at of blocksWithKeys(doc, new Set([table]))) {
      const node = doc.nodeAt(at);
      if (node?.type.name !== "table") continue;
      const places = starts(childrenOf(node), at + 1);
      const row = (index: number) => (index < node.childCount ? [places[index]!] : []);
      for (const report of rows) {
        if (report.kind === "kept-both") {
          const pair = { theirs: row(report.theirs), mine: row(report.mine) };
          if (pair.theirs.length > 0 && pair.mine.length > 0) pairs.push(pair);
        } else kept.push(...row(report.row));
      }
    }
  }
  return { pairs, kept };
}

/**
 * The `places` to highlight that aren't in a kept pair. A pair is marked as the pair, so neither
 * its blocks nor the rows and blocks inside them glow.
 */
export function outsidePairs(
  doc: ProseMirrorNode,
  places: readonly number[],
  pairs: readonly { theirs: readonly number[]; mine: readonly number[] }[],
): number[] {
  const spans = pairs.flatMap(({ theirs, mine }) =>
    [...theirs, ...mine].map((at) => ({ from: at, to: at + (doc.nodeAt(at)?.nodeSize ?? 1) })),
  );
  return places.filter((at) => !spans.some(({ from, to }) => at >= from && at < to));
}

export const outsideChangesKey = new PluginKey<DecorationSet>("nidoOutsideChanges");

type Meta = { highlight: number[]; batch: number } | { end: number };

function metaOf(transaction: Transaction): Meta | null {
  const meta: unknown = transaction.getMeta(outsideChangesKey);
  if (typeof meta !== "object" || meta === null) return null;
  if ("end" in meta && typeof meta.end === "number") return { end: meta.end };
  if (
    "highlight" in meta &&
    Array.isArray(meta.highlight) &&
    meta.highlight.every((at) => typeof at === "number") &&
    "batch" in meta &&
    typeof meta.batch === "number"
  ) {
    return { highlight: meta.highlight, batch: meta.batch };
  }
  return null;
}

let batches = 0;

/** Asks `transaction` to highlight the blocks at `places` in its document. */
export function highlight(transaction: Transaction, places: number[]): Transaction {
  if (places.length === 0) return transaction;
  batches++;
  return transaction.setMeta(outsideChangesKey, { highlight: places, batch: batches });
}

/** Whether a decoration belongs to `batch`. */
const inBatch = (batch: number) => (spec: { batch?: unknown }) => spec.batch === batch;

/**
 * A node decoration on each block that came in, which follows the block and goes after
 * `HIGHLIGHT_MS`. The style does the fade; with reduced motion it holds the tint, which then goes
 * at once.
 */
export const outsideChanges = () =>
  new Plugin<DecorationSet>({
    key: outsideChangesKey,
    state: {
      init: () => DecorationSet.empty,
      apply(transaction, set) {
        let next = set.map(transaction.mapping, transaction.doc);
        const meta = metaOf(transaction);
        if (meta && "end" in meta)
          next = next.remove(next.find(undefined, undefined, inBatch(meta.end)));
        if (meta && "highlight" in meta) {
          const added: Decoration[] = [];
          for (const at of meta.highlight) {
            const node = transaction.doc.nodeAt(at);
            if (node === null || !node.isBlock) continue;
            added.push(
              Decoration.node(
                at,
                at + node.nodeSize,
                { class: "nido-outside-change" },
                { batch: meta.batch },
              ),
            );
          }
          next = next.add(transaction.doc, added);
        }
        return next;
      },
    },
    view: (view) => {
      const timers = new Map<number, ReturnType<typeof setTimeout>>();
      return {
        update: (_view, previous) => {
          const set = outsideChangesKey.getState(view.state);
          if (!set || set === outsideChangesKey.getState(previous)) return;
          for (const decoration of set.find()) {
            const batch: unknown = decoration.spec.batch;
            if (typeof batch !== "number" || timers.has(batch)) continue;
            timers.set(
              batch,
              setTimeout(() => {
                timers.delete(batch);
                if (!view.isDestroyed) {
                  view.dispatch(
                    view.state.tr
                      .setMeta(outsideChangesKey, { end: batch })
                      .setMeta("addToHistory", false),
                  );
                }
              }, HIGHLIGHT_MS),
            );
          }
        },
        destroy: () => timers.forEach((timer) => clearTimeout(timer)),
      };
    },
    props: {
      decorations: (state) => outsideChangesKey.getState(state),
    },
  });
