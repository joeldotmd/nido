/**
 * Keep this list outside `SourceViewer` so importing it in a menu doesn't load the editor.
 * `open` returns false to leave Find to the browser.
 */
export const shownViews = new Map<HTMLElement, { inPanel: boolean; open(): boolean | void }>();

/**
 * Search a side panel only when the request comes from a page it holds.
 * Searches from lists and Details still go to the main panel.
 */
function viewFor(from: Element | null) {
  // Look for the page first. In narrow windows, side panel dialogs have no `data-panel`.
  const heldPage =
    from?.closest("[data-held-page]") ??
    from?.closest("aside[data-panel]")?.querySelector("[data-held-page]");
  return [...shownViews].find(([dom, { inPanel }]) =>
    heldPage ? heldPage.contains(dom) : !inPanel && dom.getClientRects().length > 0,
  )?.[1];
}

/** Show Find only when the target panel displays file text. */
export const canSearch = (from: Element | null) => viewFor(from) !== undefined;

/** Return false if the panel has no Source view so the browser can handle Find. */
export function openSearch(from: Element | null): boolean {
  const view = viewFor(from);
  return view !== undefined && view.open() !== false;
}
