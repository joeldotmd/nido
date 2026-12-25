import type { NidoSettings } from "@nido/core/settings-contract";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useSettings } from "@/settings/settings-context";
import { useAppWindow } from "./app-window";
import { isCommandShortcut } from "./keyboard-shortcuts";
import { isMacPlatform, isTyping } from "./use-show-hidden";

/** The panels Maximize acts on: the main panel, or a side panel beside it. */
export type MaximizablePanel = "main" | "left" | "right";

/**
 * The panel with focus: a side panel beside the main panel, else the main panel. Side panels that
 * open over the page can't be maximized.
 */
function focusedPanel(sidesBeside: boolean): MaximizablePanel {
  const panel = document.activeElement?.closest("aside[data-panel]")?.getAttribute("data-panel");
  return sidesBeside && (panel === "left" || panel === "right") ? panel : "main";
}

export type MaximizeHide = NidoSettings["maximize.hide"];

/** While a panel is maximized: what `maximize.hide` hides, and whether the hidden rows show. */
export type MaximizedLayout = { hides: MaximizeHide; revealed: boolean };

export const MaximizedLayoutContext = createContext<MaximizedLayout | null>(null);

/** The layout while a panel is maximized, or null while none is. */
export const useMaximizedLayout = () => useContext(MaximizedLayoutContext);

// Each row Maximize can hide carries `data-maximize-row`; the top edge brings them back together.
const ROW_SELECTOR = "[data-maximize-row]";

/**
 * A hidden row sits over the panel's top, slid out of sight until `revealed`. The item row sits
 * under the tabs row, which is hidden whenever it is.
 */
export function hiddenRowClasses(row: "tabs" | "item", revealed: boolean): string {
  const place = row === "tabs" ? "top-0 z-30" : "top-10 z-20";
  const slide = revealed
    ? "translate-y-0"
    : row === "tabs"
      ? "-translate-y-full"
      : "-translate-y-20";
  return `nido-motion-standard absolute inset-x-0 transition-transform ${place} ${slide}`;
}

// In pixels: the pointer reveals the rows within POINTER_EDGE of the window's top, and a touch that
// starts within TOUCH_EDGE of it reveals them once it has moved SWIPE down.
const POINTER_EDGE = 4;
const TOUCH_EDGE = 32;
const SWIPE = 24;

/**
 * A panel's Maximize names the panel; the shortcut takes the one with focus, the main panel unless
 * a side panel beside it has focus (`sidesBeside`). Escape restores when nothing else uses it. It
 * starts restored on every load, and a side panel restores once the side panels open over the page.
 * `announcement` is what the page's status region says after a change.
 */
export function useMaximize(sidesBeside: boolean) {
  const [state, setState] = useState<{ panel: MaximizablePanel | null; changed: boolean }>({
    panel: null,
    changed: false,
  });
  const { snapshot } = useSettings();
  const hides = snapshot?.values["maximize.hide"] ?? "other-panels";
  const maximized = state.panel;
  const appWindow = useAppWindow();

  const toggleMaximize = useCallback(
    (which?: MaximizablePanel) => {
      const next = which ?? focusedPanel(sidesBeside);
      setState(({ panel }) => ({ panel: panel ? null : next, changed: true }));
    },
    [sidesBeside],
  );
  if (!sidesBeside && (state.panel === "left" || state.panel === "right")) {
    setState({ panel: null, changed: true });
  }
  /** Restores the layout, as when the maximized side panel has nothing left to show. */
  const restore = useCallback(() => setState({ panel: null, changed: true }), []);

  useEffect(() => {
    const mac = isMacPlatform();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (isCommandShortcut(event, "layout.toggleMaximize", mac, appWindow)) {
        event.preventDefault();
        toggleMaximize();
        return;
      }
      // Menus and dialogs close on Escape and mark it handled before it gets here. Text fields and
      // editors keep it, and full-screen video leaves full screen with it.
      if (event.key !== "Escape" || !maximized) return;
      if (isTyping(event.target) || document.fullscreenElement) return;
      toggleMaximize();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [appWindow, maximized, toggleMaximize]);

  const revealed = useTopEdgeReveal(maximized !== null && hides !== "other-panels");
  const layout: MaximizedLayout | null = maximized ? { hides, revealed } : null;
  const announcement = state.changed ? (maximized ? "Maximized" : "Restored") : "";
  return { maximized, toggleMaximize, restore, layout, announcement };
}

const inRows = (target: EventTarget | null) =>
  target instanceof Element && target.closest(ROW_SELECTOR) !== null;

// Where the rows end once shown. Offsets leave transforms out, so a pointer heading for a row
// that's still sliding in doesn't count as leaving.
function rowsBottom(): number {
  let bottom = 0;
  for (const row of document.querySelectorAll<HTMLElement>(ROW_SELECTOR)) {
    const top = row.offsetParent?.getBoundingClientRect().top ?? 0;
    bottom = Math.max(bottom, top + row.offsetTop + row.offsetHeight);
  }
  return bottom;
}

// The rows stay while a menu opened from them is open, or keyboard focus is in them. A right-click
// menu's trigger says it's open only through `data-popup-open`, not `aria-expanded`.
const OPEN_MENU_TRIGGER = `${ROW_SELECTOR} [aria-expanded="true"], ${ROW_SELECTOR} [data-slot="context-menu-trigger"][data-popup-open]`;

function rowsInUse(): boolean {
  if (document.querySelector(OPEN_MENU_TRIGGER)) return true;
  const focused = document.activeElement;
  return focused !== null && inRows(focused) && focused.matches(":focus-visible");
}

/**
 * The rows show once the pointer reaches the top edge, a touch swipes down from it or keyboard
 * focus moves into them, and hide once the pointer moves below them, a touch lands elsewhere or
 * focus leaves them. Pull-to-refresh is off while `active`, so the swipe doesn't reload.
 */
function useTopEdgeReveal(active: boolean): boolean {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (!active) return;
    let shown = false;
    const reveal = () => {
      shown = true;
      setRevealed(true);
    };
    const hide = () => {
      if (!shown || rowsInUse()) return;
      shown = false;
      setRevealed(false);
    };
    let swipeFrom: number | null = null;

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      if (event.clientY <= POINTER_EDGE) reveal();
      else if (shown && event.clientY > rowsBottom()) hide();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" && !inRows(event.target)) hide();
    };
    const onTouchStart = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY;
      swipeFrom = y !== undefined && y <= TOUCH_EDGE ? y : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY;
      if (swipeFrom === null || y === undefined || y - swipeFrom < SWIPE) return;
      swipeFrom = null;
      reveal();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!inRows(event.target)) hide();
      else if (event.target instanceof Element && event.target.matches(":focus-visible")) reveal();
    };

    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    document.addEventListener("pointermove", onPointerMove, options);
    document.addEventListener("pointerdown", onPointerDown, options);
    document.addEventListener("touchstart", onTouchStart, options);
    document.addEventListener("touchmove", onTouchMove, options);
    document.addEventListener("focusin", onFocusIn, options);
    const styles = [document.documentElement.style, document.body.style];
    const before = styles.map((style) => style.overscrollBehaviorY);
    for (const style of styles) style.overscrollBehaviorY = "none";

    return () => {
      controller.abort();
      styles.forEach((style, index) => (style.overscrollBehaviorY = before[index] ?? ""));
      setRevealed(false);
    };
  }, [active]);

  return active && revealed;
}
