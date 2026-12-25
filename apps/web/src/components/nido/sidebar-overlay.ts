import { createContext, useContext } from "react";

/** From this width up, the sidebar sits beside the page; narrower, it opens over the page. */
export const SIDEBAR_BESIDE_PAGE = "(min-width: 1024px)";

/** Closes the sidebar's overlay; given only inside the overlay. */
export const SidebarOverlayContext = createContext<(() => void) | null>(null);

/**
 * Call it after something opens from the sidebar: it closes the overlay so the page shows, and does
 * nothing when the sidebar is beside the page.
 */
export function useCloseSidebarOverlay(): () => void {
  return useContext(SidebarOverlayContext) ?? noop;
}

function noop() {}
