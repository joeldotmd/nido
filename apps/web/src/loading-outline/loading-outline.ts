import { writeStored } from "@/lib/browser-storage";
import { outlineOf, type Panel, type Shape } from "./outline-shapes";

// The inline script in `index.html` reads this key and draws the outline, before the stylesheet and
// the app arrive. Keep the two in step: a change to the shape of what's saved needs a new version.
const STORAGE_KEY = "nido.loadingOutline";
const VERSION = 1;

/**
 * TODO(codex): what's saved of the last screen: shapes only, never any text, names or paths.
 * `step` is the browser history step it showed at, a random key the router gives each one, so the
 * outline only shows on the same page without saving which page that is.
 */
type SavedOutline = {
  version: typeof VERSION;
  step: string;
  width: number;
  height: number;
  panels: Panel[];
  shapes: Shape[];
};

const LOADING = [
  '[aria-busy="true"]',
  '[data-slot="skeleton"]',
  '[data-slot="text-skeleton"]',
].join(", ");

/** TODO(codex): saves the screen's outline, unless the app or its page is still loading. */
export function saveLoadingOutline(root: HTMLElement): void {
  const state: unknown = window.history.state;
  const step = (state as { __TSR_key?: unknown } | null)?.__TSR_key;
  const screen = root.querySelector("main");
  if (typeof step !== "string" || !screen || document.getElementById("loading-outline")) return;
  if (screen.querySelector(LOADING)) return;
  const saved: SavedOutline = {
    version: VERSION,
    step,
    width: window.innerWidth,
    height: window.innerHeight,
    ...outlineOf(screen),
  };
  // In this tab's own storage, so it goes when the tab closes and tabs don't share one.
  writeStored(STORAGE_KEY, saved, "sessionStorage");
}

/** TODO(codex): the longest the outline stays over a workspace whose page is empty. */
export const LONGEST_OVER_EMPTY_MS = 500;

/**
 * TODO(codex): takes the outline away once the app has drawn a page: its content or its own
 * placeholders. Until then the page is still blank, so the outline stays over it.
 */
export function removeOutlineOnceDrawn(root: HTMLElement): void {
  const outline = document.getElementById("loading-outline");
  if (!outline) return;
  let timer = 0;
  const remove = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    outline.remove();
  };
  const check = () => {
    const workspace = root.querySelector('main [data-panel="main"] > [role="tabpanel"]');
    if (!workspace) {
      // A page without the workspace, such as "Not found" or an error.
      if (root.querySelector('main, h1, [role="alert"]')) remove();
      return;
    }
    if (!workspace.firstElementChild) {
      if (timer === 0) timer = window.setTimeout(remove, LONGEST_OVER_EMPTY_MS);
      return;
    }
    window.clearTimeout(timer);
    timer = 0;
    // TODO(codex): no limit here: the page soon shows its placeholders by itself, and on a busy
    // device a limit could run out just before that and leave the page blank.
    if (!workspace.querySelector("[data-placeholders-wait]")) remove();
  };
  // It runs before the browser paints the change, so the screen never shows neither or both.
  const observer = new MutationObserver(check);
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-placeholders-wait"],
  });
  check();
}

/** TODO(codex): saves the outline whenever the tab is hidden, reloaded or left. */
export function keepLoadingOutline(root: HTMLElement): void {
  const save = () => {
    try {
      saveLoadingOutline(root);
    } catch {
      // Without an outline, the next load shows the plain frame.
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") save();
  });
  // A reload hides the page only after this, when some browsers no longer lay it out.
  window.addEventListener("pagehide", save);
}
