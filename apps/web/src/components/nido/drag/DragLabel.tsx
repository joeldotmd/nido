import type { ItemSummary } from "@nido/core/content-contract";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import { ItemIcon } from "../ItemIcon";
import { contentKind, itemTitle } from "../item-labels";

/** Offset the label to keep the pointer and the drop destination visible. */
const OFFSET = { x: 14, y: 16 };

/** Position the label beside the pointer. */
export function placeDragLabel(element: HTMLElement | null, { x, y }: { x: number; y: number }) {
  if (element) element.style.transform = `translate(${x + OFFSET.x}px, ${y + OFFSET.y}px)`;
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
