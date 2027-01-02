import type { ItemSummary } from "@nido/core/content-contract";
import { cn, UiIcon, useGlassTheme } from "@nido/ui";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import { ItemIcon } from "../ItemIcon";
import { contentKind, itemTitle } from "../item-labels";
import { OnGlass } from "../OnGlass";
import { itemsText } from "../several/several-sentences";

/** Offset the label to keep the pointer and the drop destination visible. */
const OFFSET = { x: 14, y: 16 };
/** Offset the label above and to the left so the finger doesn’t cover it. */
const TOUCH_OFFSET = { x: -48, y: 28 };
/** Minimum gap in pixels between the touch label and the top or sides of the window. */
const EDGE = 8;

/** Pointer coordinates and whether the drag started by touch. */
export type DragPoint = { x: number; y: number; touch: boolean };

/**
 * Place the label above the pointer if it won’t fit below, as can happen over Trash. For touch,
 * place it above the finger and keep it within the top and side edges of the window.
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
 * Show the item’s icon and name for one item or the count for several. Use the title in Pages and
 * Projects. Hide this copy from screen readers and let pointer events reach the list underneath.
 */
export function DragLabel({
  items,
  titled,
  ref,
}: {
  items: readonly ItemSummary[];
  titled: boolean;
  ref: Ref<HTMLDivElement>;
}) {
  const surface = useGlassTheme();
  const [item] = items;
  if (!item) return null;
  return createPortal(
    <div
      {...surface}
      ref={ref}
      aria-hidden="true"
      data-drag-label=""
      className={cn(
        surface.className,
        "nido-floating-surface text-navigation rounded-control pointer-events-none fixed top-0 left-0 z-60 flex w-max max-w-60 items-center gap-(--tree-row-gap) px-(--drop-label-padding-x) py-(--drop-label-padding-y)",
      )}
    >
      <OnGlass>
        {items.length > 1 ? (
          <UiIcon icon="ui.projection.pages" />
        ) : (
          <ItemIcon kind={contentKind(item)} name={item.name} layout={item.collectionLayout} />
        )}
      </OnGlass>
      {items.length > 1 ? (
        <span>{itemsText(items.length)}</span>
      ) : (
        <span className="truncate">{titled ? itemTitle(item) : item.name}</span>
      )}
    </div>,
    document.body,
  );
}
