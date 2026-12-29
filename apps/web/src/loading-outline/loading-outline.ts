import { writeStored } from "@/lib/browser-storage";
import { outlineOf, type Outline } from "./outline-shapes";

// The inline script in `index.html` reads this key before the app loads. Bump the version in both
// places when the stored format changes.
const STORAGE_KEY = "nido.loadingOutline";
const VERSION = 2;

/**
 * Save the viewport and layout without text, names, or paths. The router’s random history key
 * identifies the entry without storing its URL. The `theme` field combines the color mode, style
 * template, and text size so a reload can skip an outdated layout.
 */
type SavedOutline = Outline & {
  version: typeof VERSION;
  step: string;
  width: number;
  height: number;
  theme: string;
};

const LOADING = [
  '[aria-busy="true"]',
  '[data-slot="skeleton"]',
  '[data-slot="text-skeleton"]',
].join(", ");

/** Keep the previous outline until the workspace has finished loading and the initial outline is gone. */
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
    theme: themeOf(document.documentElement),
    ...outlineOf(screen),
  };
  // Use session storage so each tab keeps its own outline.
  writeStored(STORAGE_KEY, saved, "sessionStorage");
}

/**
 * Keep these values, their order, and the separator in sync with the inline script in `index.html`.
 */
const themeOf = (page: HTMLElement) =>
  [
    page.classList.contains("dark") ? "dark" : "light",
    page.getAttribute("data-style-template") ?? "",
    page.getAttribute("data-size") ?? "",
  ].join(" ");

/** Maximum time to cover an empty workspace panel, in milliseconds. */
export const LONGEST_OVER_EMPTY_MS = 500;

/**
 * Remove the outline when the page shows content or placeholders. Only an empty workspace panel
 * needs a timeout.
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
      // A page outside the workspace can show a heading or an error instead of a tab panel.
      if (root.querySelector('main, h1, [role="alert"]')) remove();
      return;
    }
    if (!workspace.firstElementChild) {
      if (timer === 0) timer = window.setTimeout(remove, LONGEST_OVER_EMPTY_MS);
      return;
    }
    window.clearTimeout(timer);
    timer = 0;
    // Wait for the page to reveal its placeholders. On a busy device, a timeout here could expose a
    // blank page just before they appear.
    if (!workspace.querySelector("[data-placeholders-wait]")) remove();
  };
  // Remove the outline before the browser paints the updated page so both changes appear in the same
  // frame.
  const observer = new MutationObserver(check);
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-placeholders-wait"],
  });
  check();
}

/** Save the outline when the tab becomes hidden or the browser leaves or reloads the page. */
export function keepLoadingOutline(root: HTMLElement): void {
  const save = () => {
    try {
      saveLoadingOutline(root);
    } catch {
      // A failed save shouldn’t interrupt navigation. The next load can still draw the panels.
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") save();
  });
  // Also save on `pagehide`. During a reload, some browsers stop reporting layout by the time the
  // tab becomes hidden.
  window.addEventListener("pagehide", save);
}
