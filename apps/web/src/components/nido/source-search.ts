/**
 * SourceViewer, PdfViewer, and useFindInPage register here so menus can open search
 * without loading the editor.
 * Return false from `open` to let the browser handle Ctrl/Cmd+F.
 */
export const shownViews = new Map<HTMLElement, { inPanel: boolean; open(): boolean | void }>();

/** The page a side panel holds, when `from` is in that panel. */
export const heldPageOf = (from: Element | null) =>
  // Look for the page first. In narrow windows, side panel dialogs have no `data-panel`.
  from?.closest("[data-held-page]") ??
  from?.closest("aside[data-panel]")?.querySelector("[data-held-page]");

/**
 * Search a side panel only when the request comes from a page it holds.
 * Searches from lists and Details still go to the main panel.
 */
function viewFor(from: Element | null) {
  const heldPage = heldPageOf(from);
  return [...shownViews].find(([dom, { inPanel }]) =>
    heldPage ? heldPage.contains(dom) : !inPanel && dom.getClientRects().length > 0,
  )?.[1];
}

/** Show Search when the target panel displays a page, source text, or a PDF. */
export const canSearch = (from: Element | null) => viewFor(from) !== undefined;

/** Return false if no viewer handles search so the browser can take over. */
export function openSearch(from: Element | null): boolean {
  const view = viewFor(from);
  return view !== undefined && view.open() !== false;
}
