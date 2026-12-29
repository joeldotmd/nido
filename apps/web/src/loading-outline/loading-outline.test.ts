import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import indexHtml from "../../index.html?raw";
import { withOutlineIcons } from "../../first-paint/outline-icons-plugin";
import { stylesAfterOutline } from "../../first-paint/styles-after-outline-plugin";
import {
  keepLoadingOutline,
  LONGEST_OVER_EMPTY_MS,
  removeOutlineOnceDrawn,
  saveLoadingOutline,
} from "./loading-outline";
import { OUTLINE_ICONS } from "./outline-icons";

const KEY = "nido.loadingOutline";
const RECENT_KEY = "nido.loadingOutlines";
const ADDRESS = "/n/secret-nest-a1/i/private-diary-b2";
/** The page sits between the open left panel and the right activity bar. */
const FIRST_PAGE = [
  [296, 40, 936, 760],
  [1232, 0, 48, 800],
];
const root = () => document.getElementById("root")!;
const outline = () => document.getElementById("loading-outline");
/** Add the clipping container’s offset to get the element’s position in the viewport. */
function placeOf(element: HTMLElement | SVGElement) {
  const { left, top, width, height } = element.style;
  const holder = element.parentElement!;
  const [x, y] = holder.id === "loading-outline" ? [0, 0] : [holder.style.left, holder.style.top];
  return [
    parseFloat(left) + parseFloat(String(x)),
    parseFloat(top) + parseFloat(String(y)),
    parseFloat(width),
    parseFloat(height),
  ];
}
const drawn = () => [...(outline()?.querySelectorAll<HTMLElement>("div") ?? [])];
const boxes = (color: string) =>
  drawn()
    .filter((box) => box.style.backgroundColor === `var(--outline-${color})`)
    .map(placeOf);

const screen = `
  <main>
    <section data-panel="main">
      <div role="tabpanel">
        <h1>Secret plans</h1>
        <p>In folders/private/diary.md</p>
        <svg></svg>
        <div class="card" style="background-color: rgb(1, 2, 3); border: 1px solid rgb(4, 5, 6); border-radius: 12px"></div>
        <button style="color: rgb(7, 8, 9); opacity: 0.5"><svg data-ui-icon="ui.navigation.back"></svg></button>
        <svg data-ui-icon="nido.folder"></svg>
        <div class="block">
          <p class="label" style="position: absolute; background-color: rgb(10, 11, 12)">HTML</p>
          <pre class="code" style="background-color: rgb(20, 21, 22)"></pre>
        </div>
        <a class="new" style="background-color: rgb(30, 31, 32); border: 1px solid transparent; background-clip: padding-box"></a>
      </div>
    </section>
  </main>`;

/** Run the inline outline script from `index.html` before mounting the app. */
function load(windowWidth = 1280, windowHeight = 800) {
  outline()?.remove();
  vi.stubGlobal("innerWidth", windowWidth);
  vi.stubGlobal("innerHeight", windowHeight);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.startsWith("(min-width: 1024px")
      ? windowWidth >= 1024
      : query === "(max-width: 639px)" && windowWidth < 640,
  }));
  const page = new DOMParser().parseFromString(withOutlineIcons(indexHtml), "text/html");
  const script = page.body.querySelector("script:not([src])")?.textContent;
  if (!script) throw new Error("index.html has no outline script.");
  document.body.append(document.importNode(page.querySelector("#loading-outline-icons")!, true));
  new Function(script)();
}

/** Save the sample workspace and clear the page to simulate a reload. */
function saveScreen() {
  outline()?.remove();
  root().innerHTML = screen;
  saveLoadingOutline(root());
  root().innerHTML = "";
}

describe("Loading outline", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    history.replaceState(null, "", ADDRESS);
    vi.stubGlobal("innerWidth", 1280);
    vi.stubGlobal("innerHeight", 800);
    // Supply element and text bounds because happy-dom doesn’t calculate layout.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.matches("button *, button")) return new DOMRect(340, 60, 18, 18);
      if (this.matches(".block, .code")) return new DOMRect(320, 600, 200, 80);
      if (this.matches(".label")) return new DOMRect(330, 610, 60, 20);
      if (this.matches(".new")) return new DOMRect(700, 700, 48, 48);
      if (this.matches(".card")) return new DOMRect(320, 400, 200, 80);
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
    sessionStorage.clear();
    history.replaceState(null, "", "/");
  });

  it("saves the layout without page text, names, or paths", () => {
    saveScreen();
    const saved = sessionStorage.getItem(KEY)!;
    expect(localStorage.getItem(RECENT_KEY)).toBe(`[${saved}]`);
    expect(saved).not.toMatch(/secret|plans|folders|private|diary|svg|nido|card/i);
    expect(Object.keys(JSON.parse(saved) as object).sort()).toEqual([
      "addresses",
      "groups",
      "height",
      "looks",
      "panels",
      "theme",
      "version",
      "width",
    ]);
  });

  it("reuses the saved outline in a new tab only when the address matches", () => {
    saveScreen();
    sessionStorage.clear();
    load();
    expect(boxes("shape")).toContainEqual([300, 300, 20, 20]);
    for (const other of [`${ADDRESS}?mode=source`, `${ADDRESS}#goals`, "/n/secret-nest-a1", "/"]) {
      history.replaceState(null, "", other);
      load();
      expect(boxes("shape"), other).toEqual([]);
    }
  });

  it("shows the top level of the last Nest at each home address", () => {
    localStorage.setItem("nido.lastNest", '"0190-A1"');
    history.replaceState(null, "", "/n/secret-nest-0190a1");
    saveScreen();
    expect(localStorage.getItem(RECENT_KEY)).not.toMatch(/a1|secret/i);
    for (const home of ["/", "/n", "/n/"]) {
      sessionStorage.clear();
      history.replaceState(null, "", home);
      load();
      expect(boxes("shape"), home).toContainEqual([300, 300, 20, 20]);
    }
    localStorage.setItem("nido.lastNest", '"c3"');
    load();
    expect(boxes("shape")).toEqual([]);
  });

  it("keeps one outline for each of the ten most recent addresses", () => {
    const saved = () => JSON.parse(localStorage.getItem(RECENT_KEY)!) as unknown[];
    saveScreen();
    saveScreen();
    expect(saved()).toHaveLength(1);
    for (let index = 0; index < 10; index++) {
      history.replaceState(null, "", `/n/a1/i/${index}`);
      saveScreen();
    }
    expect(saved()).toHaveLength(10);
    sessionStorage.clear();
    load();
    expect(boxes("shape")).not.toEqual([]);
    history.replaceState(null, "", ADDRESS);
    load();
    expect(boxes("shape")).toEqual([]);
  });

  it("places rows at the top of a scrolled list and keeps sticky buttons in place", () => {
    root().innerHTML = screen.replace(
      /<h1>[\s\S]*<\/a>/,
      `<div class="scroller" style="overflow-y: auto">
        <div class="list" data-skipped-rows-height="5000">
          <p class="row" style="background-color: rgb(1, 2, 3)"></p>
        </div>
        <p class="sticky" style="position: sticky; bottom: 0; background-color: rgb(4, 5, 6)"></p>
      </div>`,
    );
    Object.defineProperty(root().querySelector(".scroller")!, "scrollTop", { value: 5200 });
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      if (this.matches(".list")) return new DOMRect(336, -5060, 900, 9000);
      if (this.matches(".row")) return new DOMRect(336, -60, 900, 40);
      if (this.matches(".sticky")) return new DOMRect(1100, 720, 60, 60);
      return new DOMRect(296, 40, 984, 760);
    });
    saveLoadingOutline(root());
    root().innerHTML = "";
    load();
    const at = (color: string) =>
      drawn()
        .filter((box) => box.style.backgroundColor === color)
        .map(placeOf);
    expect(at("rgb(1, 2, 3)")).toEqual([[336, 140, 900, 40]]);
    expect(at("rgb(4, 5, 6)")).toEqual([[1100, 720, 60, 60]]);
  });

  it("shows gray placeholders on reload without exposing text or interactive controls", () => {
    saveScreen();
    load();
    expect(boxes("page")).toEqual([]);
    expect(boxes("shape")).toContainEqual([300, 300, 20, 20]);
    expect(boxes("shape").some(([left, , width]) => left === 336 && width === 200)).toBe(true);
    expect(outline()?.getAttribute("aria-hidden")).toBe("true");
    expect(outline()?.textContent).toBe("");
    expect(outline()?.querySelector("button, a, input, [tabindex]")).toBeNull();
    expect(document.getElementById("loading-outline-icons")).toBeNull();
  });

  it("preserves the position, fill, border, and corners of a card", () => {
    saveScreen();
    load();
    const card = drawn().find((box) => box.style.backgroundColor === "rgb(1, 2, 3)")!;
    expect(placeOf(card)).toEqual([320, 400, 200, 80]);
    expect(card.style.borderRadius).toBe("12px");
    expect(card.style.borderTopWidth).toBe("1px");
    expect(card.style.borderTopColor).toBe("rgb(4, 5, 6)");
  });

  it("paints the label over the code block", () => {
    saveScreen();
    load();
    const fills = drawn().map((box) => box.style.backgroundColor);
    const code = fills.indexOf("rgb(20, 21, 22)");
    expect(code).toBeGreaterThan(-1);
    expect(fills.indexOf("rgb(10, 11, 12)")).toBeGreaterThan(code);
  });

  it("keeps the button fill inside its transparent border", () => {
    saveScreen();
    load();
    const button = drawn().find((box) => box.style.backgroundColor === "rgb(30, 31, 32)")!;
    expect(placeOf(button)).toEqual([701, 701, 46, 46]);
  });

  it("draws the Back icon and uses a gray placeholder for the folder icon", () => {
    saveScreen();
    const saved = sessionStorage.getItem(KEY)!;
    load();
    const icons = [...outline()!.querySelectorAll("svg")];
    expect(icons).toHaveLength(1);
    expect(placeOf(icons[0]!)).toEqual([340, 60, 18, 18]);
    expect(icons[0]!.style.opacity).toBe("0.5");
    expect(icons[0]!.querySelector("path")).not.toBeNull();
    const { groups } = JSON.parse(saved) as { groups: [unknown, number[][]][] };
    const parts = groups.flatMap(([, list]) => list).filter(([kind]) => kind === 2);
    expect(parts.map((part) => OUTLINE_ICONS[part[5]!])).toEqual(["ui.navigation.back"]);
    expect(boxes("shape").filter(([left, top]) => left === 300 && top === 300)).toHaveLength(2);
  });

  it("shows only panels when the color mode, style template, or text size changes", () => {
    const page = document.documentElement;
    for (const [change, back] of [
      [() => page.classList.add("dark"), () => page.classList.remove("dark")],
      [
        () => page.setAttribute("data-style-template", "lyra"),
        () => page.removeAttribute("data-style-template"),
      ],
      [() => page.setAttribute("data-size", "large"), () => page.removeAttribute("data-size")],
    ] as const) {
      saveScreen();
      change();
      load();
      expect(boxes("shape")).toEqual([]);
      expect(boxes("page")).toEqual([[296, 40, 984, 760]]);
      back();
    }
  });

  it("draws the basic layout on a first visit or at an address with no saved outline", () => {
    load();
    expect(boxes("shape")).toEqual([]);
    expect(boxes("sidebar")).toEqual([[0, 0, 296, 800]]);
    expect(boxes("page")).toEqual(FIRST_PAGE);
    saveScreen();
    history.replaceState(null, "", "/n/other");
    load();
    expect(boxes("page")).toEqual([[296, 40, 984, 760]]);
    expect(boxes("shape")).toEqual([]);
  });

  it("falls back to panels when the viewport width or height changes", () => {
    saveScreen();
    load(390, 844);
    expect(boxes("sidebar")).toEqual([]);
    expect(boxes("page")).toEqual([[0, 40, 390, 804]]);
    expect(boxes("shape")).toEqual([]);
    load(1280, 700);
    expect(boxes("page")).toEqual([
      [296, 40, 936, 660],
      [1232, 0, 48, 700],
    ]);
    expect(boxes("shape")).toEqual([]);
  });

  it("uses the saved visibility and width of the side panels", () => {
    localStorage.setItem("nido.leftPanel.open", "false");
    localStorage.setItem("nido.rightPanel.open", "true");
    localStorage.setItem("nido.rightPanel.width", "400");
    load();
    expect(boxes("sidebar")).toEqual([[0, 0, 48, 800]]);
    expect(boxes("page")).toEqual([
      [48, 40, 832, 760],
      [880, 0, 400, 800],
    ]);
    // At 820 px, the page has an activity bar on each side and no open panels.
    load(820, 1180);
    expect(boxes("sidebar")).toEqual([[0, 0, 48, 1180]]);
    expect(boxes("page")).toEqual([
      [48, 40, 724, 1140],
      [772, 0, 48, 1180],
    ]);
  });

  it("ignores malformed outlines and unsupported versions", () => {
    saveScreen();
    const good = JSON.parse(sessionStorage.getItem(KEY)!) as Record<string, unknown>;
    const clip = [0, 0, 1280, 800, 0];
    const broken = [
      "{not json",
      "null",
      "7",
      "[]",
      JSON.stringify({ ...good, version: 0 }),
      JSON.stringify({ ...good, version: 2 }),
      JSON.stringify({ ...good, addresses: undefined }),
      JSON.stringify({ ...good, groups: undefined }),
      JSON.stringify({ ...good, groups: [[1, 2, 3]] }),
      JSON.stringify({ ...good, groups: [[clip, [[1, 2, 3]]]] }),
      JSON.stringify({ ...good, groups: [[clip, [["1px;position:fixed", 2, 3, 4, 5, 6, 7]]]] }),
      JSON.stringify({
        ...good,
        groups: [[clip, Array.from({ length: 5000 }, () => [1, 2, 3, 4, 5, 6, 7])]],
      }),
      JSON.stringify({ ...good, looks: [["red"]] }),
      JSON.stringify({ ...good, looks: [["url(//example.com)", "", "", "", "", "", "", ""]] }),
      JSON.stringify({ ...good, panels: "none" }),
    ];
    for (const saved of broken) {
      sessionStorage.setItem(KEY, saved);
      localStorage.setItem(RECENT_KEY, `[${saved}]`);
      load();
      expect(boxes("sidebar"), saved.slice(0, 80)).toEqual([[0, 0, 296, 800]]);
      expect(boxes("shape"), saved.slice(0, 80)).toEqual([]);
    }
  });

  it("draws panels even when the browser blocks storage", () => {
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

  it("keeps the previous outline while the page loads", () => {
    saveScreen();
    const before = sessionStorage.getItem(KEY);
    root().innerHTML = screen.replace("<h1>", '<div aria-busy="true"></div><h1>');
    saveLoadingOutline(root());
    expect(sessionStorage.getItem(KEY)).toBe(before);
    // The initial outline can still be visible even after the busy indicator disappears.
    root().innerHTML = screen;
    load();
    saveLoadingOutline(root());
    expect(sessionStorage.getItem(KEY)).toBe(before);
  });

  it("saves the outline on pagehide and when the tab becomes hidden", () => {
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

  it("keeps the outline until the workspace can show the page", async () => {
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

  it("waits for placeholders even after the empty panel timeout would have expired", async () => {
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

  it("removes the outline on pages outside the workspace and after 500ms over an empty panel", async () => {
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

describe("First paint in index.html", () => {
  it("matches the light and dark colors in the shared stylesheet", () => {
    const tokens = readFileSync(
      path.join(import.meta.dirname, "../../../../packages/ui/src/tokens.css"),
      "utf8",
    );
    const color = (block: string, name: string) =>
      new RegExp(`--${name}: (oklch\\([^)]*\\))`).exec(block)?.[1];
    // Read the light defaults first, then the overrides after `color-scheme: dark`.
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

  it("places the built stylesheet after the outline script", () => {
    const link = '<link rel="stylesheet" crossorigin href="/assets/index-1.css">';
    const built = stylesAfterOutline(indexHtml.replace("</head>", `    ${link}\n  </head>`));
    expect(built.split(link)).toHaveLength(2);
    expect(built.indexOf(link)).toBeGreaterThan(built.indexOf("nido.loadingOutline"));
    expect(built.indexOf(link)).toBeGreaterThan(built.indexOf("</head>"));
    expect(() => stylesAfterOutline("<html></html>")).toThrow("Unable to position the stylesheet.");
  });
});
