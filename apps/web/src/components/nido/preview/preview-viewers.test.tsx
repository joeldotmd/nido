import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataSourceProvider } from "@/api/data-source";
import { createNidoQueryClient } from "@/api/query-client";
import { TooltipProvider } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { demoItem } from "../../../../.storybook/demo-items";
import { contentKind } from "../item-labels";
import type { KnownItem } from "../known-item";
import { PageLoadingContext } from "../page-loading";
import { forgetClosedTabs } from "../tab-places";
import { WorkspaceContext, type WorkspaceTab } from "../workspace-context";
import { pdfPlaces } from "./PdfViewer";
import { PreviewMode } from "./PreviewMode";
import { zoomPlaces } from "./ZoomViewer";

/**
 * A stand-in for pdf.js, which happy-dom can't run: a three-page PDF, or the error `failure` sets,
 * in a viewer that keeps only its page and zoom.
 */
const pdf = vi.hoisted(() => {
  type Listener = (event: unknown) => void;
  class EventBus {
    readonly listeners = new Map<string, Set<Listener>>();
    on(name: string, listener: Listener, options?: { signal?: AbortSignal }) {
      const listeners = this.listeners.get(name) ?? new Set();
      listeners.add(listener);
      this.listeners.set(name, listeners);
      options?.signal?.addEventListener("abort", () => listeners.delete(listener));
    }
    dispatch(name: string, event: unknown) {
      for (const listener of this.listeners.get(name) ?? []) listener(event);
    }
  }
  const doc = {
    numPages: 3,
    getPage: () =>
      Promise.resolve({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 612 * scale,
          height: 792 * scale,
        }),
        render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
      }),
  };
  class PDFViewer {
    readonly eventBus: EventBus;
    pagesCount = 0;
    #page = 1;
    #scale = 1;
    constructor(options: { eventBus: EventBus }) {
      this.eventBus = options.eventBus;
      state.viewer = this;
    }
    get currentPageNumber() {
      return this.#page;
    }
    set currentPageNumber(pageNumber: number) {
      this.#page = pageNumber;
      this.eventBus.dispatch("pagechanging", { pageNumber });
    }
    get currentScale() {
      return this.#scale;
    }
    set currentScale(scale: number) {
      this.#scale = scale;
      this.eventBus.dispatch("scalechanging", { scale });
    }
    updateScale({ scaleFactor }: { scaleFactor: number }) {
      this.currentScale = this.#scale * scaleFactor;
    }
    getPageView() {
      return {
        viewport: { width: 612 * this.#scale, height: 792 * this.#scale, scale: this.#scale },
      };
    }
    scrollPageIntoView() {}
    setDocument(document: typeof doc | null) {
      this.pagesCount = document?.numPages ?? 0;
      if (document) this.eventBus.dispatch("pagesinit", {});
    }
  }
  class PasswordException extends Error {}
  class InvalidPDFException extends Error {}
  const state: { failure: Error | null; viewer: PDFViewer | null } = {
    failure: null,
    viewer: null,
  };
  const lib = {
    pdfjs: {
      AnnotationMode: { ENABLE: 2 },
      PixelsPerInch: { PDF_TO_CSS_UNITS: 96 / 72 },
      PasswordException,
      InvalidPDFException,
      getDocument: () => ({
        promise: state.failure ? Promise.reject(state.failure) : Promise.resolve(doc),
        destroy: () => Promise.resolve(),
      }),
      TouchManager: class {},
    },
    viewer: {
      EventBus,
      PDFViewer,
      PDFLinkService: class {
        setViewer() {}
        setDocument() {}
      },
      PDFFindController: class {},
      LinkTarget: { BLANK: 2 },
      FindState: { NOT_FOUND: 1 },
    },
  };
  return {
    state,
    lib,
    PasswordException,
    InvalidPDFException,
    /** Says the first page is drawn, as pdf.js does once it has drawn it. */
    drawFirstPage: () => state.viewer?.eventBus.dispatch("pagerendered", { pageNumber: 1 }),
  };
});
vi.mock("./pdf-reader", () => ({
  loadPdfJs: () => Promise.resolve(pdf.lib),
  PDF_ASSET_URLS: {},
}));

afterEach(cleanup);

/** The SVG text the viewer reads for an SVG's size; happy-dom has no server to fetch it from. */
const SIZED_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">';
let svgText = SIZED_SVG;
beforeEach(() => {
  svgText = SIZED_SVG;
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(new Response(svgText, { headers: { "Content-Type": "image/svg+xml" } })),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  pdf.state.failure = null;
  pdf.state.viewer = null;
  tabOpen = false;
});

/** Whether the shown item has a tab; most tests show it without one. */
let tabOpen = false;

const workspace = {
  nest: demoAnswers.nest,
  nestParam: "Personal",
  showTab: () => undefined,
  showNoTab: () => undefined,
  beginOpen: () => undefined,
  tabAddress: () => null,
  tabFor: (key: string) => (tabOpen ? ({ key } as WorkspaceTab) : null),
  canReopenTabs: false,
  reopenTabs: () => undefined,
  revealFolders: () => undefined,
  revealInExplorer: () => undefined,
  closeTabsWhere: () => undefined,
  explorerFolder: () => null,
  openTabs: () => [],
  showDetails: () => undefined,
};

/** Shows `path` in Preview mode, with `values` over the default settings, or no settings at all. */
function show(path: string, values?: Partial<SettingsSnapshot["values"]>) {
  const item = demoItem(path);
  const snapshot: SettingsSnapshot | null = values
    ? {
        status: "ok",
        revision: null,
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, ...values },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      }
    : null;
  // A video asks the API for its captions file.
  const { container } = render(
    <QueryClientProvider client={createNidoQueryClient()}>
      <SettingsContext value={{ connection: "live", snapshot, ready: true }}>
        <WorkspaceContext value={workspace}>
          <TooltipProvider>
            <PreviewMode item={item} title={item.name} />
          </TooltipProvider>
        </WorkspaceContext>
      </SettingsContext>
    </QueryClientProvider>,
  );
  return container;
}

/** Each file the browser draws, by its demo path, with its viewer's tag and the event it draws on. */
const DRAWN_ON = [
  ["resources/samples/sample.png", "img", "load"],
  ["resources/samples/sample.svg", "img", "load"],
  ["resources/samples/sample.webm", "video", "loadedMetadata"],
  ["resources/samples/sample.ogg", "audio", "loadedMetadata"],
] as const;

const rawUrlOf = (path: string) =>
  `/v1/nests/${demoAnswers.nest.id}/raw?path=${encodeURIComponent(path)}`;

describe("PreviewMode", () => {
  it.each(DRAWN_ON)(
    "shows %s in an <%s> reading its raw bytes, in a frame over the whole area",
    (path, tag) => {
      const name = path.split("/").at(-1)!;
      const viewer = show(path).querySelector(`${tag}[src="${rawUrlOf(path)}"]`);
      expect(viewer).not.toBeNull();
      // One region named after the file, which keyboard users can focus, filling the area.
      const frame = screen.getByRole("region", { name, hidden: true });
      expect(frame).toContainElement(viewer as HTMLElement);
      expect(frame).toHaveAttribute("tabindex", "0");
      expect(frame).toHaveClass("absolute", "inset-0");
      expect(frame.closest("[data-fills-area]")).not.toBeNull();
      // No column or visible title around it; the name stays for screen readers.
      expect(screen.getByRole("heading", { name })).toHaveClass("sr-only");
    },
  );

  it.each(DRAWN_ON)(
    "keeps %s's placeholder over its hidden <%s> until it's drawn (%s)",
    async (path, tag, event) => {
      const container = show(path);
      const viewer = container.querySelector(`${tag}[src="${rawUrlOf(path)}"]`)!;
      expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
      expect(loadingBar()).not.toBeNull();
      expect(viewer.closest(".invisible")).not.toBeNull();
      fireEvent[event](viewer);
      // An SVG is drawn once its own size is read too.
      await waitFor(() => expect(container.querySelector('[data-slot="skeleton"]')).toBeNull());
      expect(loadingBar()).toBeNull();
      expect(viewer.closest(".invisible")).toBeNull();
    },
  );

  it.each(DRAWN_ON.filter(([, tag]) => tag === "video" || tag === "audio"))(
    "shows %s's <%s> once the browser stops fetching before its metadata, so a tap can start it",
    (path, tag) => {
      const container = show(path);
      const player = container.querySelector<HTMLMediaElement>(`${tag}[src="${rawUrlOf(path)}"]`)!;
      const stops = (readyState: number) => {
        Object.defineProperty(player, "readyState", { value: readyState, configurable: true });
        fireEvent.suspend(player);
      };
      // Stopped after the metadata, as usual: `loadedmetadata` draws it.
      stops(1); // HAVE_METADATA
      expect(player.closest(".invisible")).not.toBeNull();
      // Stopped with nothing, as with no preload or a data saver.
      stops(0); // HAVE_NOTHING
      expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
      expect(loadingBar()).toBeNull();
      expect(player.closest(".invisible")).toBeNull();
    },
  );

  it("keeps an HTML file's placeholder until its sealed page has loaded", () => {
    const container = show("resources/samples/sample.html");
    const frame = screen.getByTitle("sample.html");
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    expect(frame.closest(".invisible")).not.toBeNull();
    fireEvent.load(frame);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(frame.closest(".invisible")).toBeNull();
    expect(screen.getByRole("region", { name: "sample.html" })).toContainElement(frame);
  });

  it("draws the frame with Shadow on the Page background without settings", () => {
    show("resources/samples/sample.png");
    const frame = screen.getByRole("region", { name: "sample.png", hidden: true });
    expect(frame).toHaveAttribute("data-background", "page");
    expect(frame).toHaveAttribute("data-edge", "shadow");
    const image = frame.querySelector("img");
    expect(image).toHaveClass("nido-preview-file");
    expect(image).toHaveAttribute("data-transparent", "checkerboard");
  });

  it("draws the frame with the background, edge and transparent images settings", () => {
    show("resources/samples/sample.png", {
      "preview.background": "dark",
      "preview.edge": "border",
      "preview.transparentImages": "gray",
    });
    const frame = screen.getByRole("region", { name: "sample.png", hidden: true });
    expect(frame).toHaveAttribute("data-background", "dark");
    expect(frame).toHaveAttribute("data-edge", "border");
    expect(frame.querySelector("img")).toHaveAttribute("data-transparent", "gray");
  });

  it("shows sample.zip as a file card with Download, centered in the area at once", () => {
    const path = "resources/samples/sample.zip";
    // The card's file-type icon is an image too, but nothing reads the file's own bytes.
    const container = show(path);
    expect(container.querySelector(`[src="${rawUrlOf(path)}"]`)).toBeNull();
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute(
      "href",
      `${rawUrlOf(path)}&download=1`,
    );
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(screen.queryByRole("region")).toBeNull();
    expect(container.querySelector("[data-fills-area]")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "sample.zip" })).toHaveClass("sr-only");
  });

  it("runs an HTML file in a frame that holds only its sealed page, never its raw bytes", () => {
    const path = "resources/samples/sample.html";
    const container = show(path, { "preview.htmlScripts": "run" });
    expect(container.querySelector(`[src="${rawUrlOf(path)}"]`)).toBeNull();
    const frame = screen.getByTitle("sample.html");
    expect(frame.tagName).toBe("IFRAME");
    const sealed = `/v1/nests/${demoAnswers.nest.id}/html-preview?path=${encodeURIComponent(path)}`;
    expect(frame.getAttribute("srcdoc")).toContain(new URL(sealed, window.location.href).href);
    expect(frame.getAttribute("srcdoc")).toContain('sandbox="allow-scripts"');
    // The frame takes the whole area, with no column or visible title around it.
    expect(frame).toHaveClass("h-full", "w-full");
    expect(screen.getByRole("heading", { name: "sample.html" })).toHaveClass("sr-only");
  });

  it.each([
    ["Block scripts", "block" as const],
    ["no settings", undefined],
  ])("blocks an HTML file's scripts with %s", (_label, htmlScripts) => {
    show("resources/samples/sample.html", htmlScripts && { "preview.htmlScripts": htmlScripts });
    expect(screen.getByTitle("sample.html").getAttribute("srcdoc")).toContain('sandbox=""');
  });

  it("shows an HTML file as a file card where no API can seal it, as on /demo", () => {
    const path = "resources/samples/sample.html";
    render(
      <QueryClientProvider client={createNidoQueryClient()}>
        <DataSourceProvider liveChanges={false} sealedHtml={false} moves={false}>
          <WorkspaceContext value={workspace}>
            <PreviewMode item={demoItem(path)} title="sample.html" />
          </WorkspaceContext>
        </DataSourceProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByTitle("sample.html")).toBeNull();
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute(
      "href",
      `${rawUrlOf(path)}&download=1`,
    );
  });

  it.each([
    ["resources/samples/sample.png", "img", "Unable to preview this image."],
    ["resources/samples/sample.svg", "img", "Unable to preview this image."],
    ["resources/samples/sample.webm", "video", "Unable to play this video."],
    ["resources/samples/sample.ogg", "audio", "Unable to play this audio file."],
  ])(
    "shows %s as a file card with Download in place of the <%s> the browser can't show",
    (path, tag, message) => {
      const container = show(path);
      fireEvent.error(container.querySelector(`${tag}[src="${rawUrlOf(path)}"]`)!);
      // The placeholder goes, and the card takes the viewer's place in the frame.
      expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
      expect(container.querySelector(`${tag}[src="${rawUrlOf(path)}"]`)).toBeNull();
      const frame = screen.getByRole("region", { name: path.split("/").at(-1)! });
      expect(within(frame).getByText(message)).toBeInTheDocument();
      expect(within(frame).getByRole("link", { name: "Download" })).toHaveAttribute(
        "href",
        `${rawUrlOf(path)}&download=1`,
      );
    },
  );
});

/** What memory knows of `path`'s file while it loads: its name, kind and preview kind. */
function knownFile(path: string): KnownItem {
  const item = demoItem(path);
  return {
    name: item.name,
    title: item.name,
    nameLength: item.name.length,
    path,
    kind: contentKind(item),
    modes: { modes: ["preview"], preview: item.preview },
    size: item.size,
    children: null,
    seed: "",
  };
}

/** Shows `path` loading in Preview mode, its title known or not; `arrive` shows it loaded. */
function showLoading(path: string, { title = true, sealedHtml = true } = {}) {
  const item = demoItem(path);
  const queryClient = createNidoQueryClient();
  const view = (loaded: boolean) => (
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider liveChanges={false} sealedHtml={sealedHtml} moves={false}>
        <SettingsContext value={{ connection: "live", snapshot: null, ready: true }}>
          <WorkspaceContext value={workspace}>
            <TooltipProvider>
              <PreviewMode
                item={loaded ? item : null}
                known={knownFile(path)}
                title={title ? item.name : null}
              />
            </TooltipProvider>
          </WorkspaceContext>
        </SettingsContext>
      </DataSourceProvider>
    </QueryClientProvider>
  );
  const { container, rerender } = render(view(false));
  return { container, arrive: () => rerender(view(true)) };
}

const loadingBar = () => document.querySelector('[data-slot="loading-bar"]');

/** Each file the browser shows, by its demo path. */
const BROWSER_SHOWN = [
  "resources/samples/sample.html",
  "resources/samples/sample.pdf",
  "resources/samples/sample.png",
  "resources/samples/sample.svg",
  "resources/samples/sample.webm",
  "resources/samples/sample.ogg",
];

describe("PreviewMode while the file loads", () => {
  it.each(BROWSER_SHOWN)("fills the whole area with one empty placeholder for %s", (path) => {
    const name = path.split("/").at(-1)!;
    const { container } = showLoading(path);
    const frames = container.querySelectorAll('[data-slot="skeleton"]');
    expect(frames).toHaveLength(1);
    expect(frames[0]!.childElementCount).toBe(0);
    expect(frames[0]!.closest("[data-fills-area]")).not.toBeNull();
    expect(container.querySelector('[data-slot="text-skeleton"], svg, a')).toBeNull();
    expect(container.textContent).toBe(name);
    // No column, card or visible title around it; the known name stays for screen readers.
    expect(screen.queryByRole("link", { name: "Download" })).toBeNull();
    expect(screen.getByRole("heading", { name })).toHaveClass("sr-only");
  });

  it("names no heading while an HTML file's name isn't known", () => {
    showLoading("resources/samples/sample.html", { title: false });
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("keeps the file card's placeholder for an HTML file where no API can seal it", () => {
    const { container } = showLoading("resources/samples/sample.html", { sealedHtml: false });
    // The card's name and details placeholders.
    expect(container.querySelector('[data-slot="text-skeleton"]')).not.toBeNull();
  });

  it("shows a loading bar along sample.html's placeholder with it, until the file is drawn", () => {
    const { arrive } = showLoading("resources/samples/sample.html");
    expect(loadingBar()).toHaveClass("nido-loading-bar");
    // Decorative, with no status of its own: the page's status already says the file is loading.
    expect(loadingBar()).toHaveAttribute("aria-hidden", "true");
    expect(loadingBar()).not.toHaveAttribute("role");
    arrive();
    // The file has arrived, but the browser hasn't drawn it yet.
    expect(loadingBar()).not.toBeNull();
    fireEvent.load(screen.getByTitle("sample.html"));
    expect(loadingBar()).toBeNull();
  });

  it("keeps the loading bar along sample.pdf's placeholder until its first page is drawn", async () => {
    const { arrive } = showLoading("resources/samples/sample.pdf");
    expect(loadingBar()).toHaveClass("nido-loading-bar");
    arrive();
    // The PDF has arrived and opened, but its first page isn't drawn yet.
    await screen.findByRole("toolbar", { name: "Preview controls", hidden: true });
    expect(loadingBar()).not.toBeNull();
    act(pdf.drawFirstPage);
    expect(loadingBar()).toBeNull();
  });

  it("shows no loading bar while the page keeps its placeholders hidden", () => {
    const path = "resources/samples/sample.pdf";
    const item = demoItem(path);
    render(
      <PageLoadingContext value={{ shown: false, holding: false, addLoading: () => () => {} }}>
        <WorkspaceContext value={workspace}>
          <PreviewMode item={null} known={knownFile(path)} title={item.name} />
        </WorkspaceContext>
      </PageLoadingContext>,
    );
    expect(document.querySelector('[data-slot="skeleton"]')).toHaveClass("invisible");
    expect(loadingBar()).toBeNull();
  });
});

/** Gives every element an 800 × 600 box, as the area a file fits in; happy-dom lays nothing out. */
function areaOf800By600() {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  return () => {
    width.mockRestore();
    height.mockRestore();
  };
}

/** Shows `path` in Preview mode, loaded by the browser at `natural` size, in an 800 × 600 area. */
async function showZoomable(
  path: string,
  natural: { width: number; height: number },
  values: Partial<SettingsSnapshot["values"]> = {},
) {
  const container = show(path, values);
  const image = container.querySelector<HTMLImageElement>("img")!;
  Object.defineProperty(image, "naturalWidth", { value: natural.width });
  Object.defineProperty(image, "naturalHeight", { value: natural.height });
  fireEvent.load(image);
  await waitFor(() => expect(container.querySelector('[data-slot="skeleton"]')).toBeNull());
  const frame = screen.getByRole("region", { name: path.split("/").at(-1)! });
  const surface = container.querySelector<HTMLElement>("[data-zoom-surface]")!;
  return { container, image, frame, surface };
}

const zoomLevel = () => screen.getByRole("combobox", { name: "Zoom level" });

const PDF = "resources/samples/sample.pdf";

/** Shows the three-page stand-in PDF in its reader, with its first page drawn. */
async function showPdf() {
  const container = show(PDF, {});
  const controls = await screen.findByRole("toolbar", { name: "Preview controls" });
  act(pdf.drawFirstPage);
  return { container, controls };
}

const liveRegion = (container: HTMLElement) => container.querySelector('[aria-live="polite"]');

describe("PreviewMode reading a PDF", () => {
  let restoreArea: () => void;
  beforeEach(() => {
    restoreArea = areaOf800By600();
  });
  afterEach(() => restoreArea());

  it("shows a PDF in its own reader over the whole area, with its placeholder until it's drawn", async () => {
    const container = show(PDF, {});
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    await screen.findByRole("toolbar", { name: "Preview controls", hidden: true });
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    act(pdf.drawFirstPage);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    const frame = screen.getByRole("region", { name: "sample.pdf" });
    expect(frame).toHaveClass("absolute", "inset-0");
    expect(frame.closest("[data-fills-area]")).not.toBeNull();
  });

  it("goes from page to page, saying which, and can't go past the first or last", async () => {
    const { container, controls } = await showPdf();
    const previous = within(controls).getByRole("button", { name: "Go to previous page" });
    const next = within(controls).getByRole("button", { name: "Go to next page" });
    const field = within(controls).getByRole("spinbutton", { name: "Page number" });
    expect(previous).toBeDisabled();
    expect(field).toHaveAttribute("aria-valuetext", "Page 1 of 3");
    fireEvent.click(next);
    expect(field).toHaveAttribute("aria-valuetext", "Page 2 of 3");
    expect(previous).toBeEnabled();
    await waitFor(() => expect(liveRegion(container)).toHaveTextContent("Page 2 of 3"));
    fireEvent.click(next);
    expect(next).toBeDisabled();
    expect(field).toHaveAttribute("aria-valuetext", "Page 3 of 3");
  });

  it("keeps its tab's place while the tab is open, and none once it closes", async () => {
    tabOpen = true;
    const { controls } = await showPdf();
    const tabKey = demoItem(PDF).id ?? PDF;
    const next = within(controls).getByRole("button", { name: "Go to next page" });
    fireEvent.click(next);
    expect(pdfPlaces.kept(demoAnswers.nest.id, tabKey)).toMatchObject({
      pages: 3,
      place: { page: 2 },
    });

    // The tab closes while the reader is still drawn. A change to the place then keeps nothing.
    tabOpen = false;
    forgetClosedTabs(demoAnswers.nest.id, () => false);
    fireEvent.click(next);
    expect(pdfPlaces.kept(demoAnswers.nest.id, tabKey)).toBeNull();
  });

  it("opens PDF search with Ctrl+F and returns focus to Search on Escape", async () => {
    const { container } = await showPdf();
    // Simulate a visible PDF because the test DOM has no layout.
    const shown = vi
      .spyOn(Element.prototype, "getClientRects")
      .mockReturnValue([new DOMRect(0, 0, 1, 1)] as unknown as DOMRectList);
    const find = vi.spyOn(pdf.state.viewer!.eventBus, "dispatch");
    try {
      fireEvent.keyDown(document.body, { code: "KeyF", ctrlKey: true });
      const field = screen.getByRole("textbox", { name: "Search text" });
      expect(field).toHaveFocus();
      expect(screen.getByRole("search").parentElement).toHaveClass("end-4", "top-4");
      fireEvent.change(field, { target: { value: "zebra" } });
      expect(find).toHaveBeenLastCalledWith("find", expect.objectContaining({ query: "zebra" }));
      act(() =>
        pdf.state.viewer!.eventBus.dispatch("updatefindcontrolstate", {
          state: 1,
          matchesCount: { current: 0, total: 0 },
        }),
      );
      expect(screen.getByRole("search")).toHaveTextContent("0/0");
      await waitFor(() => expect(liveRegion(container)).toHaveTextContent("No results."));
      fireEvent.keyDown(field, { key: "Escape" });
      expect(screen.queryByRole("search")).toBeNull();
      expect(screen.getByRole("button", { name: "Search" })).toHaveFocus();
    } finally {
      shown.mockRestore();
      find.mockRestore();
    }
  });

  it("moves forward and backward through PDF matches with F3 and Ctrl+G", async () => {
    await showPdf();
    const find = vi.spyOn(pdf.state.viewer!.eventBus, "dispatch");
    try {
      fireEvent.keyDown(document.body, { key: "F3", code: "F3" });
      const field = screen.getByRole("textbox", { name: "Search text" });
      expect(field).toHaveFocus();
      fireEvent.change(field, { target: { value: "fox" } });
      const frame = screen.getByRole("region", { name: "sample.pdf" });
      for (const [target, keys, findPrevious] of [
        [field, { key: "F3", code: "F3" }, false],
        [frame, { key: "F3", code: "F3", shiftKey: true }, true],
        [document.body, { key: "g", code: "KeyG", ctrlKey: true }, false],
        [frame, { key: "G", code: "KeyG", ctrlKey: true, shiftKey: true }, true],
      ] as const) {
        find.mockClear();
        // A false return value means the viewer canceled the browser's default shortcut.
        expect(fireEvent.keyDown(target, keys)).toBe(false);
        expect(find).toHaveBeenCalledExactlyOnceWith(
          "find",
          expect.objectContaining({ type: "again", query: "fox", findPrevious }),
        );
      }
    } finally {
      find.mockRestore();
    }
  });

  it("shows and hides the thumbnails with a toggle that says whether they're shown", async () => {
    const { controls } = await showPdf();
    const toggle = within(controls).getByRole("button", { name: "Show thumbnails" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("navigation", { name: "Thumbnails" })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    const thumbnails = screen.getByRole("navigation", { name: "Thumbnails" });
    expect(within(thumbnails).getAllByRole("button")).toHaveLength(3);
    expect(within(thumbnails).getByRole("button", { name: "Page 1" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("navigation", { name: "Thumbnails" })).toBeNull();
  });

  it.each([
    ["locked with a password", new pdf.PasswordException(), "The file is locked with a password."],
    ["damaged", new pdf.InvalidPDFException(), "The file is damaged."],
    ["unreadable for another reason", new Error("Network"), null],
  ])("says a PDF that's %s can't be shown, and why when that's known", async (_, error, reason) => {
    pdf.state.failure = error;
    const container = show(PDF, {});
    await screen.findByText("Unable to show this PDF.");
    if (reason) expect(screen.getByText(reason)).toBeVisible();
    else expect(screen.getByText("Unable to show this PDF.").nextElementSibling).toBeNull();
    expect(screen.getByRole("link", { name: "Download" })).toBeVisible();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Preview controls" })).toBeNull();
  });
});

describe("PreviewMode zooming an image or SVG", () => {
  let restoreArea: () => void;
  beforeEach(() => {
    restoreArea = areaOf800By600();
  });
  afterEach(() => restoreArea());

  it("fits an SVG that has only a viewBox in the area, keeping the viewBox's proportions", async () => {
    // Browsers size such an SVG differently, some as 0 × 0; its own viewBox is 1 × 4, tiny.
    svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 4"><rect/></svg>';
    const { image } = await showZoomable("resources/samples/sample.svg", { width: 0, height: 0 });
    // Fit, SVGs' Opening zoom: 600 high in the 800 × 600 area, 150 wide, past the largest zoom.
    await waitFor(() => expect(image).toHaveStyle({ width: "150px", height: "600px" }));
    expect(zoomLevel()).toHaveValue("15000%");
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    expect(fetch).toHaveBeenCalledWith(rawUrlOf("resources/samples/sample.svg"), expect.anything());
  });

  it("opens an image at Opening zoom, with the controls and the file's dimensions", async () => {
    const { image } = await showZoomable("resources/samples/sample.png", {
      width: 400,
      height: 300,
    });
    // Fit if larger keeps a small image at 100%.
    expect(image).toHaveStyle({ width: "400px", height: "300px" });
    const toolbar = screen.getByRole("toolbar", { name: "Preview controls" });
    expect(zoomLevel()).toHaveValue("100%");
    expect(within(toolbar).getByRole("button", { name: "Zoom out" })).toBeEnabled();
    expect(within(toolbar).getByText(/^400 by 300 pixels/)).toHaveClass("sr-only");
  });

  it("steps through the zoom with the buttons, and stops at the ends of the range", async () => {
    await showZoomable(
      "resources/samples/sample.png",
      { width: 400, height: 300 },
      {
        "preview.openingZoom": {
          image: 1500,
          svg: "fit",
          pdf: "fit-width-up-to-125",
          video: "fit-if-larger",
        },
      },
    );
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(zoomLevel()).toHaveValue("2000%");
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(zoomLevel()).toHaveValue("1500%");
  });

  it("keeps its tab's view while the tab is open, and none once it closes", async () => {
    tabOpen = true;
    const path = "resources/samples/sample.png";
    const size = { width: 400, height: 300 };
    await showZoomable(path, size);
    const tabKey = demoItem(path).id ?? path;
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(zoomLevel()).toHaveValue("150%");
    expect(zoomPlaces.kept(demoAnswers.nest.id, tabKey)).toMatchObject({
      file: size,
      view: { scale: 1.5 },
    });

    // The tab closes while the viewer is still drawn. A change to the view then keeps nothing.
    tabOpen = false;
    forgetClosedTabs(demoAnswers.nest.id, () => false);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(zoomLevel()).toHaveValue("200%");
    expect(zoomPlaces.kept(demoAnswers.nest.id, tabKey)).toBeNull();
  });

  it("answers the zoom keys only while the frame itself has focus", async () => {
    const { frame } = await showZoomable("resources/samples/sample.png", {
      width: 400,
      height: 300,
    });
    fireEvent.keyDown(screen.getByRole("button", { name: "Zoom in" }), { code: "Equal", key: "=" });
    expect(zoomLevel()).toHaveValue("100%");
    fireEvent.keyDown(frame, { code: "Equal", key: "=" });
    expect(zoomLevel()).toHaveValue("150%");
    // Ctrl with + stays the browser's page zoom.
    fireEvent.keyDown(frame, { code: "Equal", key: "=", ctrlKey: true });
    expect(zoomLevel()).toHaveValue("150%");
    fireEvent.keyDown(frame, { code: "Digit1", key: "1" });
    expect(zoomLevel()).toHaveValue("200%");
  });

  it("zooms with Ctrl and the wheel instead of the page, and lets the wheel by when it can't pan", async () => {
    const { surface } = await showZoomable("resources/samples/sample.png", {
      width: 400,
      height: 300,
    });
    expect(fireEvent.wheel(surface, { deltaY: 100 })).toBe(true);
    expect(zoomLevel()).toHaveValue("100%");
    // happy-dom's WheelEvent drops ctrlKey from its init.
    const pinch = new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true });
    Object.defineProperty(pinch, "ctrlKey", { value: true });
    expect(fireEvent(surface, pinch)).toBe(false);
    expect(zoomLevel()).toHaveValue("125%");
  });

  it("switches between Fit and 100% on a double-click", async () => {
    const { surface } = await showZoomable("resources/samples/sample.png", {
      width: 400,
      height: 300,
    });
    fireEvent.doubleClick(surface);
    expect(zoomLevel()).toHaveValue("200%");
    fireEvent.doubleClick(surface);
    expect(zoomLevel()).toHaveValue("100%");
  });

  it("applies a typed zoom, or a preset from the zoom field's list", async () => {
    await showZoomable("resources/samples/sample.png", { width: 400, height: 300 });
    const field = zoomLevel();
    fireEvent.click(field);
    expect(field).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("option", { name: "Fit width" }));
    expect(field).toHaveValue("200%");
    fireEvent.change(field, { target: { value: "75" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveValue("75%");
  });
});
