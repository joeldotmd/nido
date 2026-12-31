import type { ItemSummary } from "@nido/core/content-contract";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import { ItemIcon } from "../ItemIcon";
import { contentKind, itemTitle } from "../item-labels";

/** Offset the label to keep the pointer and the drop destination visible. */
const OFFSET = { x: 14, y: 16 };
/** A finger covers more: the label starts left of it and ends above it. */
const TOUCH_OFFSET = { x: -48, y: 28 };
/** The gap in pixels between a finger’s label and the sides of the window. */
const EDGE = 8;

/** Where the pointer is, and whether it’s a finger. */
export type DragPoint = { x: number; y: number; touch: boolean };

/**
 * Place the label above the pointer if it won’t fit below, as can happen over Trash. For a finger,
 * always place it above, where the finger doesn’t cover it, and keep it between the window’s sides.
 */
export function placeDragLabel(element: HTMLElement | null, { x, y, touch }: DragPoint) {
  if (!element) return;
  const { offsetWidth: width, offsetHeight: height } = element;
  let left = x + OFFSET.x;
  let top = y + OFFSET.y;
  if (touch) {
    left = Math.max(EDGE, Math.min(x + TOUCH_OFFSET.x, window.innerWidth - width - EDGE));
    top = Math.max(EDGE, y - TOUCH_OFFSET.y - height);
  } else if (top + height > window.innerHeight) {
    top = y - OFFSET.y - height;
  }
  element.style.transform = `translate(${left}px, ${top}px)`;
}

/**
 * Shows the row’s icon and name beside the pointer. In Pages, use the page title. Hide the
 * duplicate label from screen readers and let pointer events reach the list underneath.
 */
export function DragLabel({
  item,
  titled,
  ref,
}: {
  item: ItemSummary;
  titled: boolean;
  ref: Ref<HTMLDivElement>;
}) {
  return createPortal(
    <div
      ref={ref}
      aria-hidden="true"
      data-drag-label=""
      className="nido-floating-surface text-navigation rounded-control pointer-events-none fixed top-0 left-0 z-60 flex w-max max-w-60 items-center gap-(--tree-row-gap) px-(--drop-label-padding-x) py-(--drop-label-padding-y)"
    >
      <ItemIcon kind={contentKind(item)} name={item.name} />
      <span className="truncate">{titled ? itemTitle(item) : item.name}</span>
    </div>,
    document.body,
  );
}
