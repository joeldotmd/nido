import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { StepMap } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { Extension, type Editor } from "@tiptap/react";
import { blocksAt, type Blocks } from "./block-actions";
import { notSavedBlocks } from "./not-saved-marks";
import { isList, isListItem } from "./tiptap-to-page-blocks";
import { scrollerOf } from "./typed-menu-place";

/**
 * Find the block under the pointer, position its handle, and highlight it while the menu is open
 * or fade it while it's dragged (`block-drag.ts`).
 */

/** Hide hover handles when the primary pointer is coarse. */
const TOUCH_SCREEN = "(pointer: coarse)";

/** Whether the main pointer is a finger. */
export const isTouchScreen = () => window.matchMedia(TOUCH_SCREEN).matches;

/** Whether handles show beside the blocks and tables of `editor`. */
export const showsHandles = (editor: Editor) => editor.isEditable && !isTouchScreen();

/** The handle's size, as drawn. */
export const HANDLE_WIDTH = 18;
export const HANDLE_HEIGHT = 24;

/** The width of the "+" left of the handle. */
export const ADD_WIDTH = 18;

/** Horizontal gap beside the text and extra space for the “Not saved” marker. */
const GAP = 3;
const NOT_SAVED = 14;

/** Allow the pointer to reach into the left margin and just above or below the page. */
const MARGIN = 56;
const REACH = 24;

/** Use the code label height as the maximum first-line height for blocks without text. */
const LINE = 32;

export const boxAt = (view: EditorView, position: number) => {
  const shown = view.nodeDOM(position);
  return shown instanceof HTMLElement ? shown.getBoundingClientRect() : null;
};

/**
 * Find the child closest to `y`. Positions are relative to the start of the document, with `parent`
 * content starting at `start`.
 */
export function childNear(view: EditorView, parent: ProseMirrorNode, start: number, y: number) {
  const places: number[] = [];
  parent.forEach((_child, offset) => places.push(start + offset));
  // Find the last child starting at or above `y` by binary search to avoid measuring every block.
  let [low, high] = [0, places.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const box = boxAt(view, places[middle]!);
    if (box !== null && box.top <= y) low = middle;
    else high = middle - 1;
  }
  const [place, next] = [places[low], places[low + 1]];
  if (place === undefined) return null;
  const box = boxAt(view, place);
  const below = next === undefined ? null : boxAt(view, next);
  if (box !== null && below !== null && y - box.bottom > below.top - y) return next!;
  return place;
}

/** A block with one handle for everything in it. */
const isWhole = (node: ProseMirrorNode) =>
  node.isTextblock ||
  node.isAtom ||
  node.childCount === 0 ||
  node.type.name === "table" ||
  node.type.name === "blockquote";

/** Find the block under the pointer or beside it when the pointer is in the margin. */
export function blocksBeside(view: EditorView, { x, y }: { x: number; y: number }): Blocks | null {
  const page = view.dom.getBoundingClientRect();
  if (x < page.left - MARGIN || x > page.right) return null;
  if (y < page.top - REACH || y > page.bottom + REACH) return null;
  let parent = view.state.doc;
  let start = 0;
  for (;;) {
    const place = childNear(view, parent, start, y);
    const node = place === null ? null : view.state.doc.nodeAt(place);
    if (place === null || node === null) return null;
    if (isWhole(node)) return blocksAt(view.state, place);
    parent = node;
    start = place + 1;
  }
}

/** The middle of the first line of the block at `position`, in the window. */
function firstLine(view: EditorView, position: number): number | null {
  let place = position;
  let node = view.state.doc.nodeAt(place);
  while (
    node?.firstChild &&
    (isListItem(node) || isList(node) || node.type.name === "blockquote")
  ) {
    place += 1;
    node = node.firstChild;
  }
  const shown = view.nodeDOM(place);
  if (node === null || !(shown instanceof HTMLElement)) return null;
  const box = shown.getBoundingClientRect();
  // Place the table handle above the corner so it clears the row handles.
  if (node.type.name === "table") return box.top - HANDLE_HEIGHT / 2 - 1;
  const label = shown.querySelector(":scope > .nido-callout-kind")?.getBoundingClientRect();
  if (label) return label.top + label.height / 2;
  const line = Number.parseFloat(getComputedStyle(shown).lineHeight);
  const text = node.isTextblock && !node.type.spec.code && line > 0;
  return box.top + (text ? line : Math.min(box.height, LINE)) / 2;
}

/** Whether one of `blocks`, or the block they're in, is marked "Not saved". */
export const isNotSaved = (state: EditorState, { from, to }: Blocks) =>
  notSavedBlocks(state).some(({ position }) => {
    const size = state.doc.nodeAt(position)?.nodeSize ?? 0;
    return position < to && position + size > from;
  });

/** The part of the window the page shows in. */
export function paneOf(view: EditorView) {
  const pane = scrollerOf(view.dom)?.getBoundingClientRect();
  return {
    left: pane?.left ?? 0,
    right: pane?.right ?? window.innerWidth,
    top: Math.max(pane?.top ?? 0, 0),
    bottom: Math.min(pane?.bottom ?? window.innerHeight, window.innerHeight),
  };
}

/**
 * Find where a block's "+" and handle start. Align them in the margin beside the first line. If that line has scrolled out of view, keep
 * the handle beside the visible part of the block, except for a table. Return null if the handle
 * won't fit. `adds` is false where the margin has room for the handle but not for the "+", as in a
 * narrow window.
 */
export function handleSpot(
  view: EditorView,
  blocks: Blocks,
): { left: number; top: number; adds: boolean } | null {
  const line = firstLine(view, blocks.from);
  const box = boxAt(view, blocks.from);
  if (line === null || box === null) return null;
  const pane = paneOf(view);
  const isTable = view.state.doc.nodeAt(blocks.from)?.type.name === "table";
  let top = line - HANDLE_HEIGHT / 2;
  if (!isTable) top = Math.max(top, Math.min(pane.top + GAP, box.bottom - HANDLE_HEIGHT));
  if (top < pane.top || top + HANDLE_HEIGHT > pane.bottom) return null;
  const gap = GAP + (isNotSaved(view.state, blocks) ? NOT_SAVED : 0);
  const { left } = view.dom.getBoundingClientRect();
  const adds = left - GAP - HANDLE_WIDTH - ADD_WIDTH >= pane.left;
  const width = HANDLE_WIDTH + (adds ? ADD_WIDTH : 0);
  return { left: Math.max(left - gap - width, pane.left), top, adds };
}

/** The blocks with an open menu, or the ones being dragged. */
type Picked = Blocks & { dragged: boolean };

const pickedBlocksKey = new PluginKey<Picked | null>("nidoPickedBlocks");

/**
 * Current range of the blocks with an open menu or being dragged, or null if there are none or
 * they're gone.
 */
export const pickedBlocks = (state: EditorState) => pickedBlocksKey.getState(state) ?? null;

/** Highlight `blocks`, or fade them if they're `dragged`. Pass null to clear either. */
export const pickBlocks = (
  state: EditorState,
  blocks: Blocks | null,
  dragged = false,
): Transaction =>
  state.tr.setMeta(pickedBlocksKey, { blocks, dragged }).setMeta("addToHistory", false);

/**
 * Return the matching position after replacement, null if there's no reliable match, or undefined
 * if the step didn't replace this block.
 */
function inItsPlace(
  before: ProseMirrorNode,
  after: ProseMirrorNode,
  map: StepMap,
  position: number,
): number | null | undefined {
  let found: number | null | undefined;
  map.forEach((from, to, newFrom, newTo) => {
    if (position < from || position >= to) return;
    found = null;
    const $old = before.resolve(position);
    const $from = before.resolve(from);
    const $new = after.resolve(newFrom);
    const { depth } = $from;
    if ($old.depth < depth || $new.depth !== depth) return;
    // Match blocks by position only if the replacement has the same number of siblings at each
    // level.
    if (
      before.resolve(to).index(depth) - $from.index(depth) !==
      after.resolve(newTo).index(depth) - $new.index(depth)
    )
      return;
    let place = newFrom;
    let parent = $new.node(depth);
    let index = $new.index(depth);
    let steps = $old.index(depth) - $from.index(depth);
    for (let level = depth; ; level++) {
      for (; steps > 0; steps--) place += parent.child(index++).nodeSize;
      const node = parent.maybeChild(index);
      if (node === null) return;
      if (level === $old.depth) {
        if (node.type === $old.nodeAfter?.type) found = place;
        return;
      }
      const old = $old.node(level + 1);
      if (node.type !== old.type || node.childCount !== old.childCount) return;
      place += 1;
      parent = node;
      index = 0;
      steps = $old.index(level + 1);
    }
  });
  return found;
}

/** A block's text, with the Markdown of its wiki links, images and inline HTML. */
const contentOf = (node: ProseMirrorNode | null) =>
  node?.textBetween(0, node.content.size, "", ({ attrs }) => String(attrs.source ?? ""));

/**
 * Whether the block now at `now` is clearly the one that was at `old`. If its content changed, a
 * block of the same type right beside it, or beside one it's in, must have kept its own.
 */
function isSameBlock($old: ResolvedPos, $now: ResolvedPos): boolean {
  if (contentOf($old.nodeAfter) === contentOf($now.nodeAfter)) return true;
  if ($old.depth !== $now.depth) return false;
  for (let depth = 0; depth <= $old.depth; depth++) {
    const parent = $old.node(depth);
    const index = $old.index(depth);
    const contents = new Set($now.node(depth).children.map(contentOf));
    for (const beside of [parent.maybeChild(index - 1), parent.maybeChild(index + 1)]) {
      if (beside?.type === parent.child(index).type && !contents.has(contentOf(beside)))
        return false;
    }
  }
  return true;
}

/**
 * Track the selected blocks through a transaction, including replacements from disk. Return null if
 * any block can no longer be identified.
 */
export function followBlocks(transaction: Transaction, { from, to }: Blocks): Blocks | null {
  const places: number[] = [];
  transaction.before.nodesBetween(from, to, (_node, position) => {
    if (position >= from) places.push(position);
    return position < from;
  });
  const moved = places.map((start) => {
    const end = transaction.steps.reduce<number | null>((place, step, index) => {
      if (place === null) return null;
      const before = transaction.docs[index]!;
      const after = transaction.docs[index + 1] ?? transaction.doc;
      const map = step.getMap();
      const replaced = inItsPlace(before, after, map, place);
      return replaced === undefined ? map.map(place, 1) : replaced;
    }, start);
    if (end === null) return null;
    const same = isSameBlock(transaction.before.resolve(start), transaction.doc.resolve(end));
    return same ? end : null;
  });
  const [first, last] = [moved[0], moved.at(-1)];
  if (first == null || last == null || moved.includes(null)) return null;
  return { from: first, to: last + (transaction.doc.nodeAt(last)?.nodeSize ?? 0) };
}

/**
 * Return the requested range, null to clear it, or undefined if the transaction leaves the range
 * alone.
 */
function asked(meta: unknown): Picked | null | undefined {
  if (typeof meta !== "object" || meta === null || !("blocks" in meta)) return undefined;
  const { blocks } = meta;
  if (blocks === null) return null;
  if (typeof blocks !== "object" || !("from" in blocks) || !("to" in blocks)) return undefined;
  const { from, to } = blocks;
  if (typeof from !== "number" || typeof to !== "number") return undefined;
  return { from, to, dragged: "dragged" in meta && meta.dragged === true };
}

/**
 * Track the blocks with an open menu or being dragged. The first get `.nido-picked-block`, the
 * others `.nido-dragged-block`.
 */
export const PickedBlocks = Extension.create({
  name: "nidoPickedBlocks",
  addProseMirrorPlugins: () => [
    new Plugin<Picked | null>({
      key: pickedBlocksKey,
      state: {
        init: () => null,
        apply(transaction, picked) {
          const next = asked(transaction.getMeta(pickedBlocksKey));
          if (next !== undefined) return next;
          if (picked === null || !transaction.docChanged) return picked;
          const followed = followBlocks(transaction, picked);
          return followed && { ...followed, dragged: picked.dragged };
        },
      },
      props: {
        decorations(state) {
          const picked = pickedBlocks(state);
          if (picked === null) return null;
          const look = picked.dragged ? "nido-dragged-block" : "nido-picked-block";
          const looks: Decoration[] = [];
          state.doc.nodesBetween(picked.from, picked.to, (node, position) => {
            if (position < picked.from) return true;
            looks.push(Decoration.node(position, position + node.nodeSize, { class: look }));
            return false;
          });
          return DecorationSet.create(state.doc, looks);
        },
      },
    }),
  ],
});
