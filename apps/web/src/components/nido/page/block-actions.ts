import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Mapping, StepMap } from "@tiptap/pm/transform";
import type { Editor } from "@tiptap/react";
import { pairsOf } from "./kept-pairs";
import { isList, isListItem, isSentAsRead, stringAttribute } from "./tiptap-to-page-blocks";

/** Move, duplicate, or delete one block or a range of adjacent blocks in a single undo step. */

/** Tell `PageTyping` to allow this transaction because it changes only whole blocks. */
export const WHOLE_BLOCKS = "nidoWholeBlocks";

/**
 * Range from the start of the first block to the end of the last in the same list, callout, or
 * page.
 */
export type Blocks = { from: number; to: number };

/** Containers whose child blocks can move independently. */
const HOLDERS = new Set(["callout", "colonFence"]);

/** A movable block and the start of its parent's content. */
type Unit = Blocks & { holder: number };

/**
 * Find movable blocks around `$place`, starting with the outermost. Stop at a quote or table
 * because each moves as a unit. Inside a list item, a nested item, table, or callout body block can
 * move separately.
 */
function unitsAt($place: ResolvedPos, selected: ProseMirrorNode | null): Unit[] {
  const units: Unit[] = [];
  const last = $place.depth + (selected === null ? 0 : 1);
  for (let depth = 1; depth <= last; depth++) {
    const node = depth > $place.depth ? selected : $place.node(depth);
    if (node === null || node.type.name === "calloutTitle") break;
    const parent = $place.node(depth - 1);
    const alone = depth === 1 || HOLDERS.has(parent.type.name);
    if (alone || isListItem(node) || node.type.name === "table") {
      const from = depth > $place.depth ? $place.pos : $place.before(depth);
      units.push({ from, to: from + node.nodeSize, holder: $place.start(depth - 1) });
    }
    if (node.type.name === "blockquote" || node.type.name === "table") break;
  }
  return units;
}

/**
 * Return the smallest range of sibling blocks that covers the selection. A cursor in a callout
 * title selects the whole callout. Return null if there's no such range, as when the entire page is
 * selected.
 */
export function blocksAtCursor(state: EditorState): Blocks | null {
  const { selection } = state;
  const node = selection instanceof NodeSelection && selection.node.isBlock ? selection.node : null;
  const first = unitsAt(selection.$from, node);
  const last = node === null ? unitsAt(selection.$to, null) : first;
  for (const start of first.reverse()) {
    const end = last.find((unit) => unit.holder === start.holder);
    if (end !== undefined) return { from: start.from, to: end.to };
  }
  return null;
}

/** Find the first position a block can move to within its parent. */
function firstPlace($place: ResolvedPos): number {
  const { parent } = $place;
  const own = parent.firstChild;
  // A list item's own text and a callout's title stay first.
  const stays = own !== null && (isListItem(parent) || own.type.name === "calloutTitle");
  return $place.start() + (stays ? own.nodeSize : 0);
}

/** Return one range for each unresolved pair, covering both “My edit” and “Other edit”. */
function pairSpans(state: EditorState): Blocks[] {
  return pairsOf(state).map(({ theirs, mine }) => {
    const places = [...theirs, ...mine];
    const last = Math.max(...places);
    return { from: Math.min(...places), to: last + (state.doc.nodeAt(last)?.nodeSize ?? 0) };
  });
}

/** Start a separate undo step for a whole-block change. */
const change = (state: EditorState) => closeHistory(state.tr).setMeta(WHOLE_BLOCKS, true);

/** Shift the selection by `distance` and scroll it into view. */
const selectAt = (transaction: Transaction, { selection }: EditorState, distance: number) =>
  transaction
    .setSelection(selection.map(transaction.doc, new Mapping([StepMap.offset(distance)])))
    .scrollIntoView();

/**
 * Move `blocks` past the adjacent block or both versions of an unresolved edit. Return null at the
 * parent's boundary or if `blocks` overlap an unresolved edit.
 */
export function moveBlocks(
  state: EditorState,
  { from, to }: Blocks,
  way: "up" | "down",
): Transaction | null {
  const { doc } = state;
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  const beside = way === "up" ? $from.nodeBefore : $to.nodeAfter;
  if (beside === null || (way === "up" && from <= firstPlace($from))) return null;
  let target = way === "up" ? from - beside.nodeSize : to + beside.nodeSize;
  for (const pair of pairSpans(state)) {
    if (pair.from < to && pair.to > from) return null;
    if (pair.from < target && target < pair.to) target = way === "up" ? pair.from : pair.to;
  }
  const moved = doc.slice(from, to).content;
  const place = way === "up" ? target : target - (to - from);
  const transaction = change(state).delete(from, to).insert(place, moved);
  return selectAt(transaction, state, place - from);
}

/**
 * Clear these attributes on copies so they don't share the original block's identity, file
 * position, or anchor.
 */
const OWN = ["key", "blockId", "range", "anchor"];

/** Match the block ID line and any indentation or quote markers before the next line's content. */
const ID_LINE = /^<!-- nido:block-id=\S+ -->\r?\n[ \t>]*/u;

/** Copy the block and its descendants without reusing their IDs. */
function copyOf(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isText) return node;
  const attrs: Record<string, unknown> = { ...node.attrs };
  for (const name of OWN) if (name in attrs) attrs[name] = null;
  // Strip the ID line from the original Markdown too, since a table can be saved from that text.
  if (isSentAsRead(node)) attrs.exact = stringAttribute(node, "exact")?.replace(ID_LINE, "");
  return node.type.create(attrs, node.children.map(copyOf), node.marks);
}

/** Adds a copy of `blocks` right below them, without their IDs, and puts the cursor in it. */
export function duplicateBlocks(state: EditorState, { from, to }: Blocks): Transaction | null {
  if (pairSpans(state).some((pair) => pair.from < to && pair.to > from)) return null;
  const copies = state.doc.slice(from, to).content.content.map(copyOf);
  const transaction = change(state).insert(to, Fragment.from(copies));
  return selectAt(transaction, state, to - from);
}

/**
 * Remove an empty list or quote with its last block to avoid leaving a stray `-` or `>` in the
 * file.
 */
const goesEmpty = (node: ProseMirrorNode) => isList(node) || node.type.name === "blockquote";

/**
 * Delete `blocks` and any list or quote left empty. Prefer the next cursor position, otherwise use
 * the previous one. Keep an empty line in a blank page or untitled callout.
 */
export function deleteBlocks(state: EditorState, blocks: Blocks): Transaction {
  let { from, to } = blocks;
  let $from = state.doc.resolve(from);
  while (goesEmpty($from.parent) && $from.parent.content.size === to - from) {
    from = $from.before();
    to = $from.after();
    $from = state.doc.resolve(from);
  }
  const transaction = change(state).delete(from, to);
  const { paragraph } = state.schema.nodes;
  // The editor fills an empty page by itself.
  if (transaction.doc.resolve(from).parent.childCount === 0 && paragraph) {
    transaction.insert(from, paragraph.create());
  }
  const next = Selection.near(transaction.doc.resolve(from), 1);
  return transaction.setSelection(next).scrollIntoView();
}

/**
 * Apply the action to the current block or selection. Return false if it can't run. Start a new
 * undo step for subsequent typing.
 */
export function changeBlocks(
  editor: Editor,
  action: (state: EditorState, blocks: Blocks) => Transaction | null,
): boolean {
  const { view } = editor;
  const blocks = blocksAtCursor(view.state);
  const transaction = blocks && action(view.state, blocks);
  if (!transaction) return false;
  view.dispatch(transaction);
  view.dispatch(closeHistory(view.state.tr));
  return true;
}
