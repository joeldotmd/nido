import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Mapping, StepMap } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { Extension } from "@tiptap/react";
import { FROM_CORE } from "./page-typing";

/** The element that scrolls `element`: its nearest ancestor that does, or else the document. */
function scrollerOf(element: HTMLElement): Element | null {
  for (let at = element.parentElement; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight) {
      return at;
    }
  }
  return document.scrollingElement;
}

/** Finds the element of each top-level block of `doc`, as `view` shows it. */
export function blockElement(
  view: EditorView,
  doc: ProseMirrorNode,
): (index: number) => Element | null {
  const elements = view.dom.children;
  // One element for each block, unless a widget sits between them, as a gap cursor.
  if (elements.length === doc.childCount) return (index) => elements.item(index);
  return (index) => {
    const dom = view.nodeDOM(positionOf(doc, index));
    return dom instanceof Element ? dom : null;
  };
}

/** Where the top-level block at `index` starts. */
export function positionOf(doc: ProseMirrorNode, index: number): number {
  let position = 0;
  for (let before = 0; before < index; before++) position += doc.child(before).nodeSize;
  return position;
}

type Place = { position: number; top: number; scroller: Element };

/**
 * The first top-level block whose top shows in its scroller, found by halves so the layout is read
 * only a few times. Not a block partly above the screen: drawn anew it may stay a line high, and
 * all below it would move.
 */
function placeOnScreen(view: EditorView, doc: ProseMirrorNode): Place | null {
  const scroller = scrollerOf(view.dom);
  if (scroller === null || doc.childCount === 0) return null;
  const edge = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
  const element = blockElement(view, doc);
  let low = 0;
  let high = doc.childCount - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const top = element(middle)?.getBoundingClientRect().top ?? -Infinity;
    if (top >= edge) high = middle;
    else low = middle + 1;
  }
  const shown = element(low);
  if (shown === null) return null;
  return { position: positionOf(doc, low), top: shown.getBoundingClientRect().top, scroller };
}

/** Where the block at `position` is after `moving`; a block Core replaced, the one it put there. */
function mapBlock(moving: Mapping, position: number): number {
  const mapped = moving.mapResult(position, 1);
  return mapped.deleted ? moving.map(position, -1) : mapped.pos;
}

/**
 * Scrolls `scroller` by as much as `shown` moved from `top`. Less than half a pixel is left, as a
 * Page scrolls by whole ones.
 */
function scrollBack(scroller: Element, shown: Element, top: number) {
  const moved = shown.getBoundingClientRect().top - top;
  if (Math.abs(moved) >= 0.5) scroller.scrollTop += moved;
}

/**
 * Only blocks near the screen are laid out (`globals.css`), so a block that a step from Core draws
 * anew away from it, as a save's answer giving keys again does, is a line high until it's near
 * again, and what's on screen would jump. The block at the screen's top is noted before the step
 * and the Page scrolled back by as much as it moved: at once, so the browser lays out what's to
 * show, then again before it draws, as its own scroll anchoring can move the Page meanwhile. It
 * stops waiting after two frames, so the person's own scrolling isn't undone.
 */
export const KeptScrollPlace = Extension.create({
  name: "nidoKeptScrollPlace",

  addProseMirrorPlugins() {
    let view: EditorView | null = null;
    /** The place noted before a step from Core, until the view has drawn the step. */
    let noted: Place | null = null;
    /** Stops waiting to scroll back after the browser lays the blocks out. */
    let stopWaiting = () => {};
    return [
      new Plugin({
        view: (editorView) => {
          view = editorView;
          return {
            update: (updated) => {
              const place = noted;
              noted = null;
              if (place === null) return;
              const { doc } = updated.state;
              const shown = blockElement(updated, doc)(doc.resolve(place.position).index(0));
              if (shown === null) return;
              stopWaiting();
              scrollBack(place.scroller, shown, place.top);
              if (typeof ResizeObserver !== "function") return;
              // The editor's size changes as the browser lays the blocks near the screen out.
              const laidOut = new ResizeObserver(() => {
                if (shown.isConnected) scrollBack(place.scroller, shown, place.top);
              });
              laidOut.observe(updated.dom);
              let frame = requestAnimationFrame(() => {
                frame = requestAnimationFrame(() => stopWaiting());
              });
              stopWaiting = () => {
                laidOut.disconnect();
                cancelAnimationFrame(frame);
                stopWaiting = () => {};
              };
            },
            destroy: () => {
              stopWaiting();
              view = null;
              noted = null;
            },
          };
        },
        state: {
          init: () => null,
          apply: (tr, _value, oldState) => {
            if (!tr.docChanged || view === null || view.state !== oldState) return null;
            // Skip key-only steps because they never shift positions and a save can include one per
            // block.
            const moving = new Mapping(tr.mapping.maps.filter((map) => map !== StepMap.empty));
            if (noted !== null) {
              noted = { ...noted, position: mapBlock(moving, noted.position) };
            } else if (tr.getMeta(FROM_CORE) === true) {
              const place = placeOnScreen(view, oldState.doc);
              if (place !== null) noted = { ...place, position: mapBlock(moving, place.position) };
            }
            return null;
          },
        },
      }),
    ];
  },
});
