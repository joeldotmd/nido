import { compactId } from "@nido/core/addresses";
import type { PageBlock, PageDocument } from "@nido/core/content-contract";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { server } from "@/test/msw-server";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { renderNido } from "@/test/render-nido";
import { loadColorize } from "./code/colorize-loader";

/** The tabs in the tabs row, without the activity bar's contexts. */
const openTabs = () =>
  screen
    .queryAllByRole("tab")
    .filter((tab) => tab.closest("[role=tablist]")?.getAttribute("aria-label") === "Open tabs");

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;

function idOf(path: string) {
  const id = demoAnswers.byPath[path]?.id;
  if (!id) throw new Error(`No ID for ${path}.`);
  return compactId(id);
}

const tour = `${nest}/p/syntax-tour-${idOf("resources/syntax-tour")}`;

/** The syntax tour as the API sends it, with `extra` blocks after its own. */
function answerTour(...extra: PageBlock[]) {
  const document = demoAnswers.documents["resources/syntax-tour"];
  if (!document) throw new Error("No syntax tour.");
  server.use(
    http.get("/v1/nests/:nestId/items/document", () =>
      HttpResponse.json<PageDocument>({ ...document, blocks: [...document.blocks, ...extra] }),
    ),
  );
}

afterEach(() => {
  cleanup();
  // Tabs are remembered by the browser; each test starts with none.
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Page", () => {
  // Load Monaco and its TypeScript colors first, so the tests only wait on colorizing, never on
  // that first load: it took over 10s on a busy CI runner. The hook gets its own time for it.
  beforeAll(async () => {
    const { colorize } = await loadColorize();
    await colorize("const warm = 1;", "ts");
  }, 60_000);

  it("shows the Page's blocks, its code as a plain code block, without its frontmatter", async () => {
    renderNido(tour);
    expect(await screen.findByRole("heading", { name: "Goals" })).toHaveAttribute("id", "goals");
    // The `:::{note}` fence is a callout, and the raw HTML is shown as its source, labeled HTML.
    expect(screen.getByText("A colon fence.").closest("aside")).toHaveTextContent("Note");
    expect(screen.getAllByText("HTML", { selector: ".nido-source-kind" })).not.toHaveLength(0);
    expect(document.querySelector("[data-nido-code] pre.nido-code-block")).toHaveTextContent(
      "const answer = 42;",
    );
    expect(screen.queryByText(/^title:/)).not.toBeInTheDocument();
  });

  it("shows a Nido Page's title above its own text, in its tab and as its last crumb", async () => {
    renderNido(tour);
    // Its title, made from its name `syntax-tour`, then its text, which starts with a paragraph.
    const title = await screen.findByRole("heading", { level: 1, name: "Syntax Tour" });
    expect(title).toHaveClass("nido-page-title");
    await waitFor(() =>
      expect(document.querySelector(".nido-markdown")?.firstElementChild?.textContent).toMatch(
        /^A paragraph with bold/,
      ),
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toEqual([title]);
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("Syntax Tour")).toHaveAttribute("aria-current", "page");
    // The folders above keep their names.
    expect(within(crumbs).getByRole("link", { name: "resources" })).toBeInTheDocument();
    await waitFor(() => expect(openTabs().map((tab) => tab.textContent)).toEqual(["Syntax Tour"]));
  });

  it("starts a plain Markdown file with its own text, its file name in its tab and breadcrumb", async () => {
    const path = "inbox/quick-note.md";
    renderNido(`${nest}/p/quick-note-md-${idOf(path)}`);
    expect(await screen.findByText("A note without frontmatter.")).toBeInTheDocument();
    expect(document.querySelector(".nido-page-title")).toBeNull();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("quick-note.md")).toHaveAttribute("aria-current", "page");
    await waitFor(() =>
      expect(openTabs().map((tab) => tab.textContent)).toEqual(["quick-note.md"]),
    );
  });

  it("keeps the name above a folder's contents", async () => {
    renderNido(`${nest}/d/resources-${idOf("resources")}`);
    expect(await screen.findByRole("heading", { level: 1, name: "resources" })).toHaveClass(
      "nido-page-title",
    );
  });

  it("draws the Page once, code blocks included, without React errors", async () => {
    // Every block that enters or leaves the editor. A Page drawn twice replaces its first blocks.
    const drawn = new Set<Node>();
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target instanceof Element && record.target.matches(".ProseMirror")) {
          for (const block of [...record.addedNodes, ...record.removedNodes]) drawn.add(block);
        }
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const editors = node.matches(".ProseMirror")
            ? [node]
            : node.querySelectorAll(".ProseMirror");
          for (const editor of editors) for (const block of editor.children) drawn.add(block);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const errors = vi.spyOn(console, "error");
    renderNido(tour);
    await screen.findByRole("heading", { name: "Goals" });
    await waitFor(() => expect(document.querySelector("[data-nido-code] pre")).not.toBeNull());
    observer.disconnect();
    const shown = new Set(document.querySelector(".ProseMirror")?.children);
    expect(shown.size).toBeGreaterThan(1);
    // The editor starts with one empty paragraph, which the Page's blocks replace.
    expect([...drawn].filter((block) => block.textContent !== "")).toEqual([...shown]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("draws code as plain text at once, colorizes it, and again on a change to dark", async () => {
    // What each code block shows when it enters the page. With Monaco loaded, colors land a few
    // microtasks after the block is drawn, but this observer runs first, so it still sees the
    // plain text the block is drawn with.
    const drawn: { text: string; colorized: boolean }[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const blocks = node.matches("[data-nido-code]")
            ? [node]
            : node.querySelectorAll("[data-nido-code]");
          for (const block of blocks) {
            drawn.push({
              text: block.querySelector("code")?.textContent ?? "",
              colorized: block.querySelector("code span[class^='mtk']") !== null,
            });
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const inTheme = (theme: "nido-light" | "nido-dark"): SettingsStreamState => ({
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "appearance.theme": theme },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    const router = renderNido(tour, inTheme("nido-light"));
    await screen.findByRole("heading", { name: "Goals" });
    observer.disconnect();
    const block = document.querySelector<HTMLElement>("[data-nido-code]");
    // The node view's element keeps the block's attributes, as the plain node's does.
    expect(block).toHaveAttribute("data-key", "b7");
    expect(block).toHaveAttribute("data-range", "516-544");
    expect(block?.querySelector("pre.nido-code-block")).toHaveAttribute("data-language", "ts");
    // The first colorized word, `const`, and the class Monaco gave it.
    const keyword = () => block?.querySelector("code span[class^='mtk']");
    // Plain text when drawn, then colorized in the same words.
    expect(drawn).toContainEqual({ text: "const answer = 42;", colorized: false });
    expect(drawn.filter(({ colorized }) => colorized)).toEqual([]);
    await waitFor(() => expect(keyword()).toHaveTextContent("const"));
    expect(block?.querySelector("code")).toHaveTextContent("const answer = 42;");
    // `mtkN` is a position in the theme's color map, so compare the color `const` is drawn in.
    const colorOf = () => {
      const word = keyword();
      return word ? getComputedStyle(word).color : undefined;
    };
    const inLight = colorOf();
    // A real color, so an empty one can't make the dark check below pass while checking nothing.
    expect(inLight).toMatch(/^#|^rgb/);

    // In dark, `const` is drawn in the dark theme's keyword color.
    router.setSettings(inTheme("nido-dark"));
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    await waitFor(() => {
      expect(keyword()).toHaveTextContent("const");
      expect(colorOf()).not.toBe(inLight);
    });
    expect(block?.querySelector("code")).toHaveTextContent("const answer = 42;");
  });

  it("scrolls to the address's heading past a code block when the Page opens", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const range = { start: 0, end: 1 };
    const block = { id: null, range, byteRange: range, contentRange: range, children: [] };
    answerTour(
      { ...block, key: "more-code", data: { type: "code", lang: "sh", text: "echo hi" } },
      {
        ...block,
        key: "after-code",
        data: {
          type: "heading",
          depth: 2,
          anchor: "after-code",
          inline: [{ type: "text", value: "After code", range }],
        },
      },
    );
    renderNido(`${tour}#after-code`);
    const heading = await screen.findByRole("heading", { name: "After code" });
    await waitFor(() => expect(scrolled.mock.contexts).toContain(heading));
  });

  /** The demo's broken Page, which is empty, served with the syntax tour's text and blocks. */
  function serveBrokenWithBody(count?: number) {
    const broken = demoAnswers.documents["resources/broken-metadata"];
    const tour = demoAnswers.documents["resources/syntax-tour"];
    if (!broken || !tour) throw new Error("No broken Page or syntax tour.");
    const blocks = tour.blocks.slice(0, count);
    server.use(
      http.get("/v1/nests/:nestId/items/document", () =>
        HttpResponse.json<PageDocument>({ ...broken, text: tour.text, blocks }),
      ),
    );
  }

  it("says when the Page's metadata can't be read, and still shows the Page", async () => {
    serveBrokenWithBody(1);
    renderNido(`${nest}/p/broken-metadata-${idOf("resources/broken-metadata")}`);
    const notice = await screen.findByText(
      "Unable to read this Page's metadata: its ID isn't valid.",
    );
    expect(notice.closest("[role=status]")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Broken Metadata" })).toHaveClass(
      "nido-page-title",
    );
    await waitFor(() =>
      expect(document.querySelector(".nido-markdown")?.textContent).toMatch(
        /^A paragraph with bold/,
      ),
    );
  });

  it("says so above Open anyway too, for a long Page with broken metadata", async () => {
    serveBrokenWithBody();
    renderNido(`${nest}/p/broken-metadata-${idOf("resources/broken-metadata")}`, {
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "pages.warnAboveBlocks": 0.5 },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    expect(
      await screen.findByText("Unable to read this Page's metadata: its ID isn't valid."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open anyway" })).toBeInTheDocument();
  });

  it("asks before opening a long Page, and follows a changed pages.warnAboveBlocks at once", async () => {
    const withLimit = (limit: number): SettingsStreamState => ({
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "pages.warnAboveBlocks": limit },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    const tooLong =
      /^This Page has [\d,]+ blocks, over the warning limit \(1\)\. Opening it may be slow\.$/;
    const router = renderNido(tour, withLimit(1));
    expect(await screen.findByText(tooLong)).toBeInTheDocument();
    router.setSettings(withLimit(10_000));
    expect(await screen.findByRole("heading", { name: "Goals" })).toBeInTheDocument();
    expect(screen.queryByText(tooLong)).not.toBeInTheDocument();
    router.setSettings(withLimit(1));
    expect(await screen.findByText(tooLong)).toBeInTheDocument();
  });

  it("checks spelling unless pages.checkSpelling is off, and follows a change on an open Page", async () => {
    const withSpelling = (on: boolean): SettingsStreamState => ({
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "pages.checkSpelling": on },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    const router = renderNido(tour, withSpelling(true));
    const heading = await screen.findByRole("heading", { name: "Goals" });
    const editor = heading.closest("[data-swipe-through]");
    expect(editor).toHaveAttribute("spellcheck", "true");
    router.setSettings(withSpelling(false));
    await waitFor(() => expect(editor).toHaveAttribute("spellcheck", "false"));
    // The editor's other attributes stay.
    expect(editor).toHaveAttribute("data-scroll-anchors", "");
    router.setSettings(withSpelling(true));
    await waitFor(() => expect(editor).toHaveAttribute("spellcheck", "true"));
  });

  it("opens a Page without spell check while pages.checkSpelling is off", async () => {
    renderNido(tour, {
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "pages.checkSpelling": false },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    const heading = await screen.findByRole("heading", { name: "Goals" });
    expect(heading.closest("[data-swipe-through]")).toHaveAttribute("spellcheck", "false");
  });

  it("opens a link to an item in the current tab on a click or from its popup, or a new tab on a modified click", async () => {
    const router = renderNido(tour);
    const [link] = await screen.findAllByRole("link", { name: "health" });
    // The link doesn't say the item's kind; its page corrects the guess when it opens.
    expect(link).toHaveAttribute("href", `${nest}/d/health-${idOf("areas/health")}`);
    const address = `${nest}/p/health-${idOf("areas/health")}`;
    const tabs = () => openTabs().map((tab) => tab.textContent);

    // Shift+click is the browser's.
    expect(fireEvent.click(link!, { shiftKey: true })).toBe(true);
    expect(router.state.location.pathname).toBe(tour);

    expect(fireEvent.click(link!)).toBe(false);
    await waitFor(() => expect(router.state.location.pathname).toBe(address));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(await screen.findByRole("heading", { level: 1, name: "Health" })).toHaveClass(
      "nido-page-title",
    );
    expect(await screen.findByText("Sleep and exercise.")).toBeInTheDocument();
    await waitFor(() => expect(tabs()).toEqual(["Health"]));

    router.history.back();
    const [shown] = await screen.findAllByRole("link", { name: "health" });
    await waitFor(() => expect(tabs()).toEqual(["Syntax Tour"]));
    expect(fireEvent.contextMenu(shown!)).toBe(false);
    expect(router.state.location.pathname).toBe(tour);
    const menu = await screen.findByRole("menu");
    expect(menu).toHaveTextContent("health");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Open" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(address));
    await waitFor(() => expect(tabs()).toEqual(["Health"]));

    router.history.back();
    const [again] = await screen.findAllByRole("link", { name: "health" });
    await waitFor(() => expect(tabs()).toEqual(["Syntax Tour"]));
    expect(fireEvent.click(again!, { ctrlKey: true })).toBe(false);
    await waitFor(() => expect(tabs()).toEqual(["Syntax Tour", "Health"]));
  });

  it("scrolls to a heading for a link within the Page, on a click, from its popup or a Ctrl+click", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderNido(tour);
    const goals = await screen.findByRole("heading", { name: "Goals" });
    const [link] = screen.getAllByRole("link", { name: /goals/i });
    expect(fireEvent.click(link!)).toBe(false);
    expect(scrolled.mock.contexts).toContain(goals);
    expect(screen.queryByRole("menu")).toBeNull();

    scrolled.mockClear();
    expect(fireEvent.contextMenu(link!)).toBe(false);
    expect(scrolled.mock.contexts).not.toContain(goals);
    const menu = await screen.findByRole("menu");
    expect(menu).toHaveTextContent("Goals");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Open" }));
    expect(scrolled.mock.contexts).toContain(goals);

    scrolled.mockClear();
    expect(fireEvent.click(link!, { ctrlKey: true })).toBe(false);
    expect(scrolled.mock.contexts).toContain(goals);
  });

  it("scrolls to the heading the address names when the Page opens", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderNido(`${tour}#goals`);
    const goals = await screen.findByRole("heading", { name: "Goals" });
    await waitFor(() => expect(scrolled.mock.contexts).toContain(goals));
  });

  it("scrolls to a heading whose anchor has a percent sign, written escaped in the link", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const range = { start: 0, end: 1 };
    const block = { id: null, range, byteRange: range, contentRange: range, children: [] };
    answerTour(
      {
        ...block,
        key: "percent-heading",
        data: {
          type: "heading",
          depth: 2,
          anchor: "100%",
          inline: [{ type: "text", value: "Full", range }],
        },
      },
      {
        ...block,
        key: "percent-link",
        data: {
          type: "paragraph",
          inline: [
            {
              type: "link",
              // `[to full](#100%25)`: Core decodes the escape into the anchor.
              href: "#100%25",
              title: null,
              rawTitle: null,
              range,
              link: { kind: "fragment", fragment: { kind: "heading", anchor: "100%" } },
              children: [{ type: "text", value: "to full", range }],
            },
          ],
        },
      },
    );
    renderNido(tour);
    const heading = await screen.findByRole("heading", { name: "Full" });
    expect(fireEvent.click(screen.getByRole("link", { name: "to full" }), { ctrlKey: true })).toBe(
      false,
    );
    expect(scrolled.mock.contexts).toContain(heading);
  });

  it("says why a broken link goes nowhere, and doesn't follow it", async () => {
    renderNido(tour);
    const broken = await screen.findByRole("link", { name: "notes" });
    expect(broken).toHaveClass("nido-link-broken");
    expect(broken).toHaveAttribute("title", "More than one item matches this link.");
    expect(broken).not.toHaveAttribute("href");
    expect(fireEvent.click(broken)).toBe(false);
    const menu = await screen.findByRole("menu");
    expect(menu).toHaveTextContent("More than one item matches this link.");
    const open = within(menu).getByRole("menuitem", { name: "Open" });
    expect(open).toHaveAttribute("aria-disabled", "true");
    expect(open).toHaveAccessibleDescription("More than one item matches this link.");
  });

  it("a right-click on another link while a popup is open shows that link's popup, and keeps it", async () => {
    renderNido(tour);
    const [health] = await screen.findAllByRole("link", { name: "health" });
    fireEvent.contextMenu(health!);
    expect(await screen.findByRole("menu")).toHaveTextContent("health");

    // A whole right-click on the next link, in the order a browser sends it: the first popup
    // closes on the press outside it, before the right-click opens the next one.
    const notes = screen.getByRole("link", { name: "notes" });
    // Fake time from here, so a close the press or the right-click put off would come due below.
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(notes, { button: 2, pointerType: "mouse" });
      fireEvent.mouseDown(notes, { button: 2 });
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.contextMenu(notes, { button: 2 });
      fireEvent.pointerUp(notes, { button: 2, pointerType: "mouse" });
      fireEvent.mouseUp(notes, { button: 2 });
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(screen.getByRole("menu")).toHaveTextContent("More than one item matches this link.");
      expect(document.querySelector(".nido-link-current")).toHaveTextContent("notes");
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens a link outside Nido in a new tab", async () => {
    const range = { start: 0, end: 1 };
    answerTour({
      key: "extra",
      id: null,
      range,
      byteRange: range,
      contentRange: range,
      data: {
        type: "paragraph",
        inline: [
          {
            type: "link",
            href: "https://example.com",
            title: "nido:not-shown",
            rawTitle: "nido:not-shown",
            range,
            link: { kind: "external", href: "https://example.com" },
            children: [{ type: "text", value: "Example", range }],
          },
        ],
      },
      children: [],
    });
    renderNido(tour);
    const external = await screen.findByRole("link", { name: "Example" });
    expect(external).toHaveAttribute("href", "https://example.com");
    expect(external).toHaveAttribute("target", "_blank");
    expect(external).toHaveAttribute("rel", "noopener noreferrer");
    expect(external).not.toHaveAttribute("title");
  });
});
