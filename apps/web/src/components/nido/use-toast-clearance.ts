import { useOnScreenKeyboard } from "@nido/ui";
import { useLayoutEffect } from "react";
import { useSettings } from "@/settings/settings-context";

/** How far in from the window's edge toasts sit with nothing in the way (`bottom-4`, `top-4`). */
const TOAST_INSET = 16;

/** The largest offset in pixels keeps toasts clear of all overlapping elements. */
const clearances = new Map<HTMLElement, number>();

function setClearance(element: HTMLElement, clearance: number) {
  if (clearance > 0) clearances.set(element, clearance);
  else clearances.delete(element);
  const { style } = document.documentElement;
  if (clearances.size === 0) style.removeProperty("--toast-clearance");
  else style.setProperty("--toast-clearance", `${Math.max(...clearances.values())}px`);
}

/**
 * Moves toasts clear of `element` when they'd overlap it, `gap` pixels away, through
 * `--toast-clearance` on the page, which the toasts' viewport adds to its offset. `top` says
 * `element` is at the top edge. Toasts at the other edge, or beside it, stay where they are. The
 * on-screen keyboard moves all toasts to the top when it opens.
 */
export function useToastClearance(
  element: HTMLElement | null,
  { top, gap }: { top: boolean; gap: number },
) {
  const { snapshot } = useSettings();
  const toastPosition = snapshot?.values["appearance.toastPosition"] ?? "bottom-right";
  const toastsAtTop = useOnScreenKeyboard() || toastPosition.startsWith("top");
  useLayoutEffect(() => {
    if (!element) return;
    function update() {
      if (!element) return;
      const viewport = document.querySelector('[data-slot="toast-viewport"]');
      const box = element.getBoundingClientRect();
      const toasts = viewport?.getBoundingClientRect();
      const overlaps =
        toasts !== undefined &&
        toastsAtTop === top &&
        toasts.left < box.right &&
        box.left < toasts.right;
      const clearance = top ? box.bottom : window.innerHeight - box.top;
      setClearance(element, overlaps && clearance > 0 ? clearance + gap - TOAST_INSET : 0);
    }
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    // Its container changing width can move it sideways, as Contents' does beside the details panel.
    if (element.parentElement) observer?.observe(element.parentElement);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      setClearance(element, 0);
    };
  }, [element, top, gap, toastPosition, toastsAtTop]);
}
