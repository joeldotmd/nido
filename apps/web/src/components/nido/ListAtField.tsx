import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Puts `box` exactly over `field`, in `area`'s coordinates. */
function cover(box: HTMLElement, field: HTMLElement, area: HTMLElement) {
  const from = area.getBoundingClientRect();
  const at = field.getBoundingClientRect();
  box.style.left = `${at.left - from.left - area.clientLeft}px`;
  box.style.top = `${at.top - from.top - area.clientTop}px`;
  box.style.width = `${at.width}px`;
  box.style.height = `${at.height}px`;
}

/**
 * The list of a `field` inside a glass surface, drawn in `area` instead: glass can't blur the page
 * from inside another glass surface. `children` is placed as if it were in the field, against a box
 * that stays over it. `area` is positioned, and the field's owner draws again when the field moves.
 */
export function ListAtField({
  field,
  area,
  children,
}: {
  field: HTMLElement;
  area: HTMLElement;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // After every draw, since the field can move without changing size, as over a zoomed video.
  useLayoutEffect(() => {
    if (ref.current) cover(ref.current, field, area);
  });
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (ref.current) cover(ref.current, field, area);
    });
    observer.observe(area);
    if (field.offsetParent) observer.observe(field.offsetParent);
    return () => observer.disconnect();
  }, [field, area]);
  return createPortal(
    <div ref={ref} className="pointer-events-none absolute *:pointer-events-auto">
      {children}
    </div>,
    area,
  );
}
