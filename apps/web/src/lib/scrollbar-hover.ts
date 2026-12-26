/**
 * The attribute an element carries while the pointer is on one of its scrollbars, or drags one:
 * its scrollbars then widen and show their track and arrows (`index.css`). A scrollbar's parts
 * each know only when the pointer is on that part, so the whole bar can't be told apart in CSS.
 */
export const SCROLLBAR_HOVER = "data-scrollbar-hover";

/** An element's box and the room its scrollbars take, as the browser lays it out. */
export type ScrollerBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  clientLeft: number;
  clientTop: number;
  clientWidth: number;
  clientHeight: number;
  borderRight: number;
  borderBottom: number;
};

/** Whether the point (`x`, `y`) is on the box's vertical scrollbar, at its right, or its bottom one. */
export function onScrollbar(box: ScrollerBox, x: number, y: number): boolean {
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
  // An inline box, or an SVG part, has no client box and never scrolls.
  if (box.clientWidth === 0 && box.clientHeight === 0) return false;
  const verticalStart = box.left + box.clientLeft + box.clientWidth;
  const verticalEnd = box.right - box.borderRight;
  if (verticalEnd > verticalStart && x >= verticalStart && x <= verticalEnd) return true;
  const horizontalStart = box.top + box.clientTop + box.clientHeight;
  const horizontalEnd = box.bottom - box.borderBottom;
  return horizontalEnd > horizontalStart && y >= horizontalStart && y <= horizontalEnd;
}

function boxOf(element: Element): ScrollerBox {
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    clientLeft: element.clientLeft,
    clientTop: element.clientTop,
    clientWidth: element.clientWidth,
    clientHeight: element.clientHeight,
    borderRight: Number.parseFloat(style.borderRightWidth) || 0,
    borderBottom: Number.parseFloat(style.borderBottomWidth) || 0,
  };
}

/**
 * Marks with `SCROLLBAR_HOVER` the element whose scrollbar a mouse or pen is on, and keeps the
 * mark until the drag ends. Ignore touch input. Return a function that removes the listeners.
 */
export function followScrollbarHover(target: Document): () => void {
  let marked: Element | null = null;
  let dragging = false;
  // Measured at most once a frame, for the pointer's latest place.
  let pending: PointerEvent | null = null;
  let frame = 0;
  const mark = (element: Element | null) => {
    if (element === marked) return;
    marked?.removeAttribute(SCROLLBAR_HOVER);
    element?.setAttribute(SCROLLBAR_HOVER, "");
    marked = element;
  };
  const check = (event: PointerEvent) => {
    const element = event.target instanceof Element ? event.target : null;
    mark(element && onScrollbar(boxOf(element), event.clientX, event.clientY) ? element : null);
  };
  const move = (event: PointerEvent) => {
    if (dragging || event.pointerType === "touch") return;
    pending = event;
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (pending && !dragging) check(pending);
      pending = null;
    });
  };
  const down = (event: PointerEvent) => {
    if (marked && event.target === marked) dragging = true;
  };
  const up = (event: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    check(event);
  };
  const leave = () => {
    if (!dragging) mark(null);
  };
  target.addEventListener("pointermove", move, { passive: true });
  target.addEventListener("pointerdown", down, true);
  target.addEventListener("pointerup", up, true);
  target.addEventListener("pointercancel", up, true);
  target.documentElement.addEventListener("pointerleave", leave);
  return () => {
    cancelAnimationFrame(frame);
    mark(null);
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerdown", down, true);
    target.removeEventListener("pointerup", up, true);
    target.removeEventListener("pointercancel", up, true);
    target.documentElement.removeEventListener("pointerleave", leave);
  };
}
