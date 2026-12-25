import { useLayoutEffect } from "react";
import { useSettings } from "@/settings/settings-context";

/** How far in from the window's edge toasts sit with nothing in the way (`bottom-4`, `top-4`). */
const TOAST_INSET = 16;

/**
 * Moves toasts clear of `element` when they'd overlap it, `gap` pixels away, through
 * `--toast-clearance` on the page, which the toasts' viewport adds to its offset. `top` says
 * `element` is at the top edge. Toasts at the other edge, or beside it, stay where they are.
 */
export function useToastClearance(
  element: HTMLElement | null,
  { top, gap }: { top: boolean; gap: number },
) {
  const { snapshot } = useSettings();
  const toastPosition = snapshot?.values["appearance.toastPosition"] ?? "bottom-right";
  useLayoutEffect(() => {
    if (!element) return;
    const root = document.documentElement;
    function update() {
      if (!element) return;
      const viewport = document.querySelector('[data-slot="toast-viewport"]');
      const box = element.getBoundingClientRect();
      const toasts = viewport?.getBoundingClientRect();
      const overlaps =
        toasts !== undefined &&
        toastPosition.startsWith("top") === top &&
        toasts.left < box.right &&
        box.left < toasts.right;
      const clearance = top ? box.bottom : window.innerHeight - box.top;
      if (overlaps && clearance > 0) {
        root.style.setProperty(
          "--toast-clearance",
          `${Math.max(0, clearance + gap - TOAST_INSET)}px`,
        );
      } else {
        root.style.removeProperty("--toast-clearance");
      }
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
      root.style.removeProperty("--toast-clearance");
    };
  }, [element, top, gap, toastPosition]);
}
