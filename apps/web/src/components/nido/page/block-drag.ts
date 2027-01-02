import type { EditorView } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useRef, useState, type PointerEvent as Press } from "react";
import { canMoveBlocksTo, changeBlocks, moveBlocksTo, type Blocks } from "./block-actions";
import { boxAt, childNear, paneOf, pickBlocks, pickedBlocks } from "./block-handle";
import { scrollerOf } from "./typed-menu-place";

/**
 * Drag one of the page's own blocks by its handle. A copy of the block follows the pointer, and a
 * line shows where the block goes. The block itself stays in its place until the drop.
 */

/** How far a press moves before it's a drag. */
const SLOP = 4;

/** Within this distance of the page's top or bottom edge it scrolls, faster nearer to the edge. */
const EDGE = 48;
/** The fastest it scrolls, in pixels a second. */
const FASTEST = 1200;

/** How far the drop line is from the page's first or last block. */
const OUTSIDE = 8;

/** The copy's room around the block, in the page's color. */
export const COPY_ROOM = { x: 8, y: 6 };
/** The drop line's thickness. */
export const LINE = 3;

type Point = { x: number; y: number };
type Line = { left: number; top: number; width: number };

/** Where `blocks` go if they're dropped at `x`, `y`, or null where that moves nothing. */
function dropPlace(
  view: EditorView,
  blocks: Blocks,
  { x, y }: Point,
): { target: number; line: Line } | null {
  const { state } = view;
  const pane = paneOf(view);
  if (x < pane.left || x > pane.right) return null;
  const height = Math.min(Math.max(y, pane.top), pane.bottom);
  const near = childNear(view, state.doc, 0, height);
  const box = near === null ? null : boxAt(view, near);
  if (near === null || box === null) return null;
  const isBelow = height > (box.top + box.bottom) / 2;
  const target = near + (isBelow ? (state.doc.nodeAt(near)?.nodeSize ?? 0) : 0);
  if (!canMoveBlocksTo(state, blocks, target)) return null;
  const { nodeBefore, nodeAfter } = state.doc.resolve(target);
  const above = nodeBefore && boxAt(view, target - nodeBefore.nodeSize);
  const below = nodeAfter && boxAt(view, target);
  let top = box.bottom + OUTSIDE;
  if (above && below) top = (above.bottom + below.top) / 2;
  else if (below) top = below.top - OUTSIDE;
  if (top < pane.top || top > pane.bottom) return null;
  const { left, width } = view.dom.getBoundingClientRect();
  return { target, line: { left, top, width } };
}

/** How far to scroll in `seconds` with the pointer at `y`: up is negative. */
function edgeScroll(y: number, pane: { top: number; bottom: number }, seconds: number) {
  const past = y < pane.top + EDGE ? y - pane.top - EDGE : Math.max(0, y - pane.bottom + EDGE);
  const step = Math.min(Math.abs(past) / EDGE, 1) * FASTEST * seconds;
  return Math.sign(past) * Math.ceil(step);
}

/** What the editor adds to a block that the copy doesn't show. */
const MARKS = ["nido-dragged-block", "nido-picked-block", "ProseMirror-selectednode"];

/** The block at `position` as the page draws it, in copies of the elements its styles need. */
function copyOf(view: EditorView, position: number): HTMLElement | null {
  const block = view.nodeDOM(position);
  if (!(block instanceof HTMLElement)) return null;
  const copy = block.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return null;
  copy.classList.remove(...MARKS);
  copy.style.margin = "0";
  const now = block.querySelectorAll("*");
  copy.querySelectorAll("*").forEach((element, index) => {
    // A wide table or code line stays scrolled sideways once the copy is in the document.
    const { scrollLeft = 0 } = now[index] ?? {};
    if (scrollLeft > 0) requestAnimationFrame(() => (element.scrollLeft = scrollLeft));
  });
  for (const element of [copy, ...copy.querySelectorAll("[id]")]) element.removeAttribute("id");
  const page = document.createElement("div");
  // The page's own classes and `contenteditable`, which its styles ask for, and `style`, which has
  // the callout arrow's picture (`SourcePickerHost.tsx`).
  for (const { name, value } of view.dom.attributes) {
    if (["class", "contenteditable", "style"].includes(name)) page.setAttribute(name, value);
  }
  page.classList.remove("ProseMirror-focused");
  page.append(copy);
  const content = document.createElement("div");
  content.className = "nido-page-content";
  content.append(page);
  return content;
}

/** The color behind `element`. */
function colorBehind(element: Element): string {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const { backgroundColor } = getComputedStyle(at);
    if (!/^(transparent|rgba\(0, 0, 0, 0\))$/.test(backgroundColor)) return backgroundColor;
  }
  return "Canvas";
}

/**
 * Use `top` unless the copy would cover the drop line. In that case, place it just below the line.
 */
function clearOf(line: Line | null, top: number, height: number) {
  if (line === null || top + height + COPY_ROOM.y <= line.top - LINE / 2) return top;
  return Math.max(top, line.top + LINE / 2 + COPY_ROOM.y);
}

/** What a drag shows: the copy at `left`, `top`, and the drop line. */
export type BlockDrag = {
  copy: HTMLElement;
  color: string;
  left: number;
  top: number;
  width: number;
  line: Line | null;
};

/** The block at a handle and the document it was found in. */
type Handled = { blocks: Blocks; doc: EditorView["state"]["doc"] };

/**
 * `press` starts watching a press on a handle, whose block `handled` gives. `onStart` runs once it's
 * a drag, and `onEnd` when that's over, with the pointer's place. Escape ends it and moves nothing,
 * as does the block going away. `wasDrag` says whether the last press became a drag, so the click
 * that ends it opens no menu.
 */
export function useBlockDrag(
  editor: Editor,
  on: { handled(): Handled | null; onStart(): void; onEnd(at: Point): void },
) {
  const [drag, setDrag] = useState<BlockDrag | null>(null);
  const wasDrag = useRef(false);
  /** Ends the press or drag there is, and moves nothing. */
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), [editor]);

  const press = useCallback(
    (event: Press<HTMLElement>) => {
      cancel.current?.();
      wasDrag.current = false;
      if (event.button !== 0 || event.ctrlKey || event.pointerType === "touch") return;
      const { view } = editor;
      const { currentTarget: button, pointerId, clientX, clientY } = event;
      let at: Point = { x: clientX, y: clientY };
      let frame = 0;

      const stop = () => {
        cancelAnimationFrame(frame);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKey, true);
        cancel.current = null;
      };
      const end = (drops: boolean) => {
        stop();
        if (!wasDrag.current) return;
        setDrag(null);
        if (!view.isDestroyed) {
          const blocks = pickedBlocks(view.state);
          const place = drops && editor.isEditable && blocks && dropPlace(view, blocks, at);
          view.dispatch(pickBlocks(view.state, null));
          if (blocks && place) {
            changeBlocks(editor, (state) => moveBlocksTo(state, blocks, place.target), blocks);
            view.focus();
          }
        }
        on.onEnd(at);
      };

      const start = () => {
        const handled = on.handled();
        // Stop tracking the press if this block can't be dragged. Otherwise the pointer could pick up
        // a different block as the handle moves.
        // Until the handle has caught up with a change, its block's place isn't known.
        if (handled === null || handled.doc !== view.state.doc || !editor.isEditable) return stop();
        const { blocks } = handled;
        // Only the page's own blocks: not a list's items, or what's in a callout.
        if (view.state.doc.resolve(blocks.from).depth > 0) return stop();
        const box = boxAt(view, blocks.from);
        let copy = copyOf(view, blocks.from);
        if (box === null || copy === null) return stop();
        wasDrag.current = true;
        try {
          // Keeps the pointer's shape, and hears a release outside the window.
          button.setPointerCapture(pointerId);
        } catch {
          // The pointer is already gone, and its release ends the drag.
        }
        window.addEventListener("keydown", onKey, true);
        const color = colorBehind(view.dom);
        const grab = { x: clientX - box.left, y: clientY - box.top };
        const { width } = view.dom.getBoundingClientRect();
        view.dispatch(pickBlocks(view.state, blocks, true));
        on.onStart();
        let { doc } = view.state;
        let last = performance.now();
        const follow = (now: number) => {
          const picked = view.isDestroyed ? null : pickedBlocks(view.state);
          if (picked === null || copy === null) return end(false);
          if (view.state.doc !== doc) {
            doc = view.state.doc;
            copy = copyOf(view, picked.from) ?? copy;
          }
          // A tab in the background gets no frames, so a long wait counts as a short one.
          const step = edgeScroll(at.y, paneOf(view), Math.min(now - last, 50) / 1000);
          last = now;
          if (step !== 0) scrollerOf(view.dom)?.scrollBy({ top: step, behavior: "instant" });
          const line = dropPlace(view, picked, at)?.line ?? null;
          const top = clearOf(line, at.y - grab.y, box.height);
          const next = { copy, color, left: at.x - grab.x, top, width, line };
          setDrag((shown) => (isSame(shown, next) ? shown : next));
          frame = requestAnimationFrame(follow);
        };
        follow(last);
      };

      const onMove = (moved: PointerEvent) => {
        if (moved.pointerId !== pointerId) return;
        at = { x: moved.clientX, y: moved.clientY };
        if (!wasDrag.current && Math.hypot(at.x - clientX, at.y - clientY) > SLOP) start();
      };
      const onUp = (released: PointerEvent) => {
        if (released.pointerId !== pointerId) return;
        at = { x: released.clientX, y: released.clientY };
        end(true);
      };
      const onCancel = (canceled: PointerEvent) => {
        if (canceled.pointerId === pointerId) end(false);
      };
      const onKey = (key: KeyboardEvent) => {
        if (key.key !== "Escape") return;
        key.preventDefault();
        key.stopPropagation();
        end(false);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      cancel.current = () => end(false);
    },
    [editor, on],
  );
  return { drag, press, wasDrag };
}

const isSame = (one: BlockDrag | null, other: BlockDrag) =>
  one !== null &&
  one.copy === other.copy &&
  one.left === other.left &&
  one.top === other.top &&
  one.line?.top === other.line?.top &&
  one.line?.left === other.line?.left &&
  one.line?.width === other.line?.width;
