import { compactId } from "@nido/core/addresses";
import { isRecord } from "@nido/ui";
import { readStored, writeStored } from "@/lib/browser-storage";
import { readLastNest } from "@/routes/last-nest";
import { outlineOf, type Outline } from "./outline-shapes";

// Session storage holds this tab’s outline. Local storage shares recent outlines with new tabs and
// windows. The script in `index.html` reads both before the app loads. When the format changes,
// update the version in both files.
const STORAGE_KEY = "nido.loadingOutline";
const RECENT_KEY = "nido.loadingOutlines";
const MOST_RECENT = 10;
const VERSION = 3;

/**
 * Save the viewport size and layout without page text, names, or paths. Each entry in `addresses`
 * is a hash. The `theme` field lets the browser skip this layout if the color mode, style
 * template, or text size has changed.
 */
type SavedOutline = Outline & {
  version: typeof VERSION;
  addresses: number[];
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
  const screen = root.querySelector("main");
  if (!screen || document.getElementById("loading-outline")) return;
  if (screen.querySelector(LOADING)) return;
  const saved: SavedOutline = {
    version: VERSION,
    addresses: addressCodes(window.location),
    width: window.innerWidth,
    height: window.innerHeight,
    theme: themeOf(document.documentElement),
    ...outlineOf(screen),
  };
  writeStored(STORAGE_KEY, saved, "sessionStorage");
  const others = (readStored(RECENT_KEY, isOutlineList) ?? []).filter(
    ({ addresses }) => addresses[0] !== saved.addresses[0],
  );
  writeStored(RECENT_KEY, [saved, ...others].slice(0, MOST_RECENT));
}

const isOutlineList = (value: unknown): value is Pick<SavedOutline, "addresses">[] =>
  Array.isArray(value) &&
  value.every((entry: unknown) => isRecord(entry) && Array.isArray(entry.addresses));

/**
 * Hash the page address first. At the top level of the last Nest opened, also hash the Nest ID so
 * the home addresses can find this outline. Keep both lookups in sync with `index.html`.
 */
function addressCodes({ pathname, search, hash }: Location): number[] {
  const own = codeOf(pathname + search + hash);
  const nest = readLastNest();
  const [, segment] = /^\/n\/([^/]+)\/?$/.exec(pathname) ?? [];
  const isTop = nest !== undefined && segment?.endsWith(`-${compactId(nest)}`) === true;
  return isTop ? [own, codeOf(nest)] : [own];
}

/** Use FNV-1a to match an address without saving the address itself. */
function codeOf(address: string): number {
  let code = 2166136261;
  for (let index = 0; index < address.length; index++) {
    code = Math.imul(code ^ address.charCodeAt(index), 16777619);
  }
  return code >>> 0;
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
