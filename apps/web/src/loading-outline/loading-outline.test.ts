import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import indexHtml from "../../index.html?raw";
import { stylesAfterOutline } from "../../first-paint/styles-after-outline-plugin";
import {
  keepLoadingOutline,
  LONGEST_OVER_EMPTY_MS,
  removeOutlineOnceDrawn,
  saveLoadingOutline,
} from "./loading-outline";

const KEY = "nido.loadingOutline";
const STEP = "k3x9";
const root = () => document.getElementById("root")!;
const outline = () => document.getElementById("loading-outline");
const boxes = (color: string) =>
  [...(outline()?.children ?? [])]
    .map((box) => (box as HTMLElement).style)
    .filter((style) => style.backgroundColor === `var(--outline-${color})`)
    .map(({ left, top, width, height }) => [left, top, width, height].map(parseFloat));

const screen = `
  <main>
    <section data-panel="main">
      <div role="tabpanel">
        <h1>Secret plans</h1>
        <p>In folders/private/diary.md</p>
        <svg></svg>
      </div>
    </section>
  </main>`;

/** Runs index.html's outline script, as the browser does before the app loads. */
function load(windowWidth = 1280, windowHeight = 800) {
  outline()?.remove();
  vi.stubGlobal("innerWidth", windowWidth);
  vi.stubGlobal("innerHeight", windowHeight);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(min-width: 1024px)" && windowWidth >= 1024,
  }));
  const script = new DOMParser()
    .parseFromString(indexHtml, "text/html")
    .body.querySelector("script:not([src])")?.textContent;
  if (!script) throw new Error("index.html has no outline script.");
  new Function(script)();
}

/** What's saved, as the app saves it from `screen`. */
function saveScreen() {
  outline()?.remove();
  root().innerHTML = screen;
  saveLoadingOutline(root());
  root().innerHTML = "";
}

// TODO(codex): test names
describe("the loading outline", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    history.replaceState({ __TSR_key: STEP }, "");
    vi.stubGlobal("innerWidth", 1280);
    vi.stubGlobal("innerHeight", 800);
    // happy-dom lays nothing out.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this.matches("svg") ? new DOMRect(300, 300, 20, 20) : new DOMRect(296, 40, 984, 760);
    });
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(
      () => [new DOMRect(336, 150, 201, 40)] as unknown as DOMRectList,
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    history.replaceState(null, "");
  });

  it("saves shapes only, with no text, names or paths", () => {
    saveScreen();
    const saved = sessionStorage.getItem(KEY)!;
    expect(saved).not.toMatch(/secret|plans|folders|private|diary/i);
    expect(Object.keys(JSON.parse(saved) as object).sort()).toEqual(
      ["height", "panels", "shapes", "step", "version", "width"].sort(),
    );
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("draws the last screen's shapes on the same page", () => {
    saveScreen();
    load();
    expect(boxes("page")).toEqual([[296, 40, 984, 760]]);
    expect(boxes("shape")).toContainEqual([300, 300, 20, 20]);
    expect(boxes("shape").some(([left, , width]) => left === 336 && width === 200)).toBe(true);
    expect(outline()?.getAttribute("aria-hidden")).toBe("true");
    expect(outline()?.textContent).toBe("");
  });

  it("draws only the panels on another page, and on the first visit", () => {
    load();
    expect(boxes("shape")).toEqual([]);
    expect(boxes("sidebar")).toEqual([[0, 0, 296, 800]]);
    expect(boxes("page")).toEqual([[296, 40, 984, 760]]);
    saveScreen();
    history.replaceState({ __TSR_key: "other" }, "");
    load();
    expect(boxes("page")).toEqual([[296, 40, 984, 760]]);
    expect(boxes("shape")).toEqual([]);
  });

  it("draws the plain panels in a window of another size", () => {
    saveScreen();
    load(390, 844);
    expect(boxes("sidebar")).toEqual([]);
    expect(boxes("page")).toEqual([[0, 40, 390, 804]]);
    expect(boxes("shape")).toEqual([]);
    load(1280, 700);
    expect(boxes("page")).toEqual([[296, 40, 984, 660]]);
    expect(boxes("shape")).toEqual([]);
  });

  it("draws the side panels as this browser remembers them", () => {
    localStorage.setItem("nido.leftPanel.open", "false");
    localStorage.setItem("nido.rightPanel.open", "true");
    localStorage.setItem("nido.rightPanel.width", "400");
    load();
    expect(boxes("sidebar")).toEqual([]);
    expect(boxes("page")).toEqual([
      [0, 40, 880, 760],
      [880, 0, 400, 800],
    ]);
  });

  it("draws the plain panels when what's saved is broken or from another version", () => {
    saveScreen();
    const good = JSON.parse(sessionStorage.getItem(KEY)!) as Record<string, unknown>;
    const broken = [
      "{not json",
      "null",
      "7",
      "[]",
      JSON.stringify({ ...good, version: 0 }),
      JSON.stringify({ ...good, version: 2 }),
      JSON.stringify({ ...good, shapes: undefined }),
      JSON.stringify({ ...good, shapes: [[1, 2, 3]] }),
      JSON.stringify({ ...good, shapes: [["1px;position:fixed", 2, 3, 4, 5]] }),
      JSON.stringify({ ...good, shapes: Array.from({ length: 5000 }, () => [1, 2, 3, 4, 5]) }),
      JSON.stringify({ ...good, panels: "none" }),
    ];
    for (const saved of broken) {
      sessionStorage.setItem(KEY, saved);
      load();
      expect(boxes("sidebar"), saved.slice(0, 80)).toEqual([[0, 0, 296, 800]]);
      expect(boxes("shape"), saved.slice(0, 80)).toEqual([]);
    }
  });

  it("draws the plain panels when the browser blocks storage", () => {
    const blocked = {
      getItem() {
        throw new DOMException("Blocked", "SecurityError");
      },
    };
    vi.stubGlobal("localStorage", blocked);
    vi.stubGlobal("sessionStorage", blocked);
    load();
    expect(boxes("sidebar")).toEqual([[0, 0, 296, 800]]);
    vi.unstubAllGlobals();
  });

  it("keeps the last outline while a page is still loading", () => {
    saveScreen();
    const before = sessionStorage.getItem(KEY);
    history.replaceState({ __TSR_key: "loading" }, "");
    root().innerHTML = screen.replace("<h1>", '<div aria-busy="true"></div><h1>');
    saveLoadingOutline(root());
    expect(sessionStorage.getItem(KEY)).toBe(before);
    // Nor while the outline itself still shows.
    root().innerHTML = screen;
    load();
    saveLoadingOutline(root());
    expect(sessionStorage.getItem(KEY)).toBe(before);
  });

  it("saves as the tab is hidden or left", () => {
    root().innerHTML = screen;
    keepLoadingOutline(root());
    expect(sessionStorage.getItem(KEY)).toBeNull();
    window.dispatchEvent(new Event("pagehide"));
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
    sessionStorage.clear();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
  });

  it("goes once the page has drawn, not while it's blank", async () => {
    load();
    removeOutlineOnceDrawn(root());
    root().innerHTML = '<section aria-label="Notifications"></section>';
    await Promise.resolve();
    expect(outline()).not.toBeNull();
    root().innerHTML = screen.replace("<h1>", "<p data-placeholders-wait></p><h1>");
    await Promise.resolve();
    expect(outline()).not.toBeNull();
    root().querySelector("[data-placeholders-wait]")!.removeAttribute("data-placeholders-wait");
    await Promise.resolve();
    expect(outline()).toBeNull();
  });

  it("stays while the page waits to show its placeholders, however slow the device is", async () => {
    load();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    removeOutlineOnceDrawn(root());
    root().innerHTML =
      '<main><section data-panel="main"><div role="tabpanel"></div></section></main>';
    await Promise.resolve();
    root().querySelector('[role="tabpanel"]')!.innerHTML = "<p data-placeholders-wait></p>";
    await Promise.resolve();
    vi.advanceTimersByTime(LONGEST_OVER_EMPTY_MS * 10);
    expect(outline()).not.toBeNull();
    root().querySelector("p")!.removeAttribute("data-placeholders-wait");
    await Promise.resolve();
    expect(outline()).toBeNull();
  });

  it("goes for a page without the workspace, and never stays long over an empty one", async () => {
    load();
    removeOutlineOnceDrawn(root());
    root().innerHTML = "<div><h1>Not found</h1></div>";
    await Promise.resolve();
    expect(outline()).toBeNull();

    root().innerHTML = "";
    load();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    removeOutlineOnceDrawn(root());
    root().innerHTML =
      '<main><section data-panel="main"><div role="tabpanel"></div></section></main>';
    await Promise.resolve();
    expect(outline()).not.toBeNull();
    vi.advanceTimersByTime(LONGEST_OVER_EMPTY_MS);
    expect(outline()).toBeNull();
  });
});

describe("index.html", () => {
  it("paints the outline in the stylesheet's colors", () => {
    const tokens = readFileSync(
      path.join(import.meta.dirname, "../../../../packages/ui/src/tokens.css"),
      "utf8",
    );
    const color = (block: string, name: string) =>
      new RegExp(`--${name}: (oklch\\([^)]*\\))`).exec(block)?.[1];
    // Light's colors come first in the file, Dark's in the block that starts with its color-scheme.
    const light = tokens.slice(tokens.indexOf("--background:"));
    const dark = tokens.slice(tokens.indexOf("color-scheme: dark;"));
    const rule = (selector: string) => {
      const start = indexHtml.indexOf(`      ${selector} {`);
      return indexHtml.slice(start, indexHtml.indexOf("}", start));
    };
    for (const [block, css, page] of [
      [light, rule("#loading-outline"), color(light, "canvas")],
      [dark, rule(".dark #loading-outline"), color(tokens, "brand-ink")],
    ] as const) {
      expect(css).toContain(`background-color: ${color(block, "background")}`);
      expect(css).toContain(`--outline-sidebar: ${color(block, "sidebar")}`);
      expect(css).toContain(`--outline-page: ${page}`);
      expect(css).toContain(`--outline-line: ${color(block, "border")}`);
      const text = color(block, "muted-foreground")!.replace(")", " / 15%)");
      expect(css).toContain(`--outline-shape: ${text}`);
    }
    expect(rule("  body")).toContain(`background-color: ${color(light, "background")}`);
    expect(rule("  .dark body")).toContain(`background-color: ${color(dark, "background")}`);
  });

  it("loads the built stylesheet after the outline, so it doesn't hold up the first paint", () => {
    const link = '<link rel="stylesheet" crossorigin href="/assets/index-1.css">';
    const built = stylesAfterOutline(indexHtml.replace("</head>", `    ${link}\n  </head>`));
    expect(built.split(link)).toHaveLength(2);
    expect(built.indexOf(link)).toBeGreaterThan(built.indexOf("nido.loadingOutline"));
    expect(built.indexOf(link)).toBeGreaterThan(built.indexOf("</head>"));
    expect(() => stylesAfterOutline("<html></html>")).toThrow("index.html needs");
  });
});
