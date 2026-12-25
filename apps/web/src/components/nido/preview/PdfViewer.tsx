import type { ItemSummary } from "@nido/core/content-contract";
import { PDF_CONTROL_IDS, PDF_ZOOM_PERCENT_LIMITS } from "@nido/core/setting-choices";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { EventBus, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { rawUrl } from "@/api/raw-url";
import { useAppearanceMode } from "@/appearance/appearance-mode";
import {
  Button,
  bundledThemes,
  isRecord,
  UiIcon,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
} from "@nido/ui";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { InfoTooltip } from "../InfoTooltip";
import { viewerCommand } from "../keyboard-shortcuts";
import { tabPart, useTabPart } from "../tab-places";
import { useWorkspace } from "../workspace-context";
import { loadPdfJs, PDF_ASSET_URLS } from "./pdf-reader";
import { atTop, PreviewControls, type ControlsPosition } from "./PreviewControls";
import { usePreviewFrame } from "./PreviewFrame";
import { useIdleControls } from "./use-idle-controls";
import type { ZoomPreset } from "./ZoomField";
import { stepScale, zoomPercent, type Size } from "./zoom-math";
import { useEntryFor } from "../trash/trashed-place";

/** How a PDF's zoom follows the area: a fit mode, or null for a set zoom. */
type PdfFit = "fit-width-up-to-125" | "fit" | "fit-width";

/** Where a PDF was left: its page, and its zoom (`scale`, 1 for 100%) or the fit it followed. */
type PdfPlace = { page: number; scale: number; fit: PdfFit | null };

/** The place each tab's PDF was left at, with its page count then. */
export const pdfPlaces = tabPart<{ pages: number; place: PdfPlace }>();

const MIN_SCALE = PDF_ZOOM_PERCENT_LIMITS.min / 100;
const MAX_SCALE = PDF_ZOOM_PERCENT_LIMITS.max / 100;
/** The most Fit width, up to 125% zooms to. */
const FIT_WIDTH_LIMIT = 1.25;
/** The space around and between pages, in CSS pixels (`.nido-pdf` in `globals.css`). */
const PAGE_MARGIN = 16;
/** Below this width the controls keep only the page field and − % +, with the rest in More controls. */
const COMPACT_WIDTH = 560;
/** How far an arrow key scrolls, in CSS pixels; with Shift, and for Page Up and Down, this share of the area. */
const ARROW_PAN = 40;
const FAR_PAN = 0.8;
/** How much the wheel zooms per pixel it turns, and the most one turn can zoom by. */
const WHEEL_ZOOM_RATE = 0.01;
const WHEEL_ZOOM_LIMIT = 1.25;
/** While a wheel or pinch zooms, pages are stretched and drawn again this long after it stops, in ms. */
const GESTURE_DRAW_DELAY = 400;
/** How long the zoom or a search's result must stay before it's announced, in milliseconds. */
const ANNOUNCE_DELAY = 500;
/** A page change this soon after a link is clicked, in milliseconds, came from the link. */
const LINK_PAGE_CHANGE_MS = 1000;
/** A thumbnail's width in CSS pixels. */
const THUMBNAIL_WIDTH = 112;
/** A US Letter page's proportions, for thumbnails until the first page's are known. */
const LETTER_ASPECT = 8.5 / 11;

/** The zoom field's presets for a PDF. */
const PDF_PRESETS: readonly ZoomPreset[] = [
  { label: "Fit page", fit: "fit" },
  { label: "Fit width", fit: "fit-width" },
  { label: "50%", percent: 50 },
  { label: "100%", percent: 100 },
  { label: "200%", percent: 200 },
  { label: "400%", percent: 400 },
];

/**
 * pdf.js can't read the theme's CSS colors, so Dark pages get the dark theme's editor colors as
 * values. Another dark theme would need its own colors here.
 */
const DARK_PAGE_COLORS = {
  background: bundledThemes["nido-dark"].editor.canvas,
  foreground: bundledThemes["nido-dark"].editor.foreground,
};

type PageColors = typeof DARK_PAGE_COLORS;

/** Where the search row floats: at the edge across from the controls, lined up with them. */
const SEARCH_POSITION_CLASSES: Record<ControlsPosition, string> = {
  "bottom-right": "top-4 right-4",
  "bottom-center": "top-4 left-1/2 -translate-x-1/2",
  "bottom-left": "top-4 left-4",
  "top-right": "bottom-4 right-4",
  "top-center": "bottom-4 left-1/2 -translate-x-1/2",
  "top-left": "bottom-4 left-4",
};

const justifyClass = (position: ControlsPosition) =>
  position.endsWith("right")
    ? "justify-end"
    : position.endsWith("center")
      ? "justify-center"
      : "justify-start";

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
/** pdf.js keeps zooms to two decimals. */
const roundScale = (scale: number) => Math.round(scale * 100) / 100;

/** The scale that fits a page of `page` size (at 100%) in `area` by `mode`, within the limits. */
function fitScale(mode: PdfFit, page: Size, area: Size): number {
  const width = (area.width - 2 * PAGE_MARGIN) / page.width;
  const height = (area.height - 2 * PAGE_MARGIN) / page.height;
  if (mode === "fit") return clampScale(Math.min(width, height));
  if (mode === "fit-width-up-to-125") return clampScale(Math.min(FIT_WIDTH_LIMIT, width));
  return clampScale(width);
}

/** The size of page `pageNumber` at 100%, from its view, whatever its zoom; null if unknown. */
function pageSize(viewer: PDFViewer, pageNumber: number, cssUnits: number): Size | null {
  const view: unknown = viewer.getPageView(pageNumber - 1);
  if (!isRecord(view) || !isRecord(view.viewport)) return null;
  const { width, height, scale } = view.viewport;
  if (typeof width !== "number" || typeof height !== "number" || typeof scale !== "number") {
    return null;
  }
  if (scale <= 0) return null;
  return { width: (width / scale) * cssUnits, height: (height / scale) * cssUnits };
}

/** A loaded PDF in its pdf.js viewer. */
type Session = {
  viewer: PDFViewer;
  eventBus: EventBus;
  doc: PDFDocumentProxy;
  /** CSS pixels per PDF unit at 100%. */
  cssUnits: number;
};

type Matches = { current: number; total: number; notFound: boolean };
const NO_MATCHES: Matches = { current: 0, total: 0, notFound: false };

type PdfControlId = (typeof PDF_CONTROL_IDS)[number];

/**
 * A PDF drawn by pdf.js. It opens at Opening zoom, or at the page and zoom it was left at while its
 * tab stays open, and follows its fit mode when the area changes size. Ctrl or ⌘ with the wheel,
 * and a pinch, zoom at the pointer. Its keys work while the frame or the pages have focus. Links to
 * websites open in a new tab. With Dark pages on in a dark theme, pictures turn gray with light and
 * dark swapped.
 *
 * `onDrawn` runs once the first page is drawn. `onFailed` gets the reason to show, or null for
 * none.
 */
export function PdfViewer({
  item,
  src,
  onDrawn,
  onFailed,
}: {
  item: ItemSummary;
  src: string;
  onDrawn(): void;
  onFailed(reason: string | null): void;
}) {
  const { snapshot } = useSettings();
  const values = snapshot?.values;
  const dark = useAppearanceMode() === "dark";
  const darkPages = dark && values?.["preview.pdfPageColors"] === "dark";
  // A new viewer for new page colors, since pdf.js takes them once.
  return (
    <PdfReader
      key={String(darkPages)}
      item={item}
      src={src}
      pageColors={darkPages ? DARK_PAGE_COLORS : null}
      onDrawn={onDrawn}
      onFailed={onFailed}
    />
  );
}

function PdfReader({
  item,
  src,
  pageColors,
  onDrawn,
  onFailed,
}: {
  item: ItemSummary;
  src: string;
  pageColors: PageColors | null;
  onDrawn(): void;
  onFailed(reason: string | null): void;
}) {
  const { snapshot } = useSettings();
  const values = snapshot?.values;
  const position = values?.["preview.controlsPosition"] ?? "bottom-center";
  const layout = values?.["preview.controlsLayout"] ?? "floating";
  const shownControls: readonly PdfControlId[] =
    values?.["preview.controls"].pdf ?? PDF_CONTROL_IDS;
  const opening = values?.["preview.openingZoom"].pdf ?? "fit-width-up-to-125";
  const steps = values?.["preview.zoomSteps"] ?? "standard";
  const mouseWheel = values?.["preview.mouseWheel"] ?? "pan";
  const docked = layout === "docked";
  const top = atTop(position);
  const tooltipSide = top ? "bottom" : "top";

  const { nest } = useWorkspace();
  const entryFor = useEntryFor();
  const tabPlace = useTabPart(pdfPlaces, item.id ?? item.path);
  const frame = usePreviewFrame();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [pagesElement, setPagesElement] = useState<HTMLDivElement | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState<number | null>(null);
  const [fit, setFit] = useState<PdfFit | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Matches>(NO_MATCHES);
  const [announcement, setAnnouncement] = useState("");
  const searchField = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const linkClickedAt = useRef(Number.NEGATIVE_INFINITY);
  const leftoverZoom = useRef(1);
  const idle = useIdleControls({
    enabled: !docked && (values?.["preview.hideControlsWhenIdle"] ?? true),
    delayMs: (values?.["preview.hideControlsDelay"] ?? 2) * 1000,
  });
  const pages = session?.viewer.pagesCount ?? 0;
  const compact = width !== null && width < COMPACT_WIDTH;

  const areaSize = (): Size | null =>
    container && container.clientWidth > 0 && container.clientHeight > 0
      ? { width: container.clientWidth, height: container.clientHeight }
      : null;

  /**
   * Fits the current page by `mode` and follows it as the area changes size. False if the area has
   * no size yet, in which case it fits once it has one.
   */
  function fitTo(current: Session, mode: PdfFit): boolean {
    setFit(mode);
    const size = pageSize(current.viewer, current.viewer.currentPageNumber, current.cssUnits);
    const area = areaSize();
    if (!size || !area) return false;
    current.viewer.currentScale = fitScale(mode, size, area);
    return true;
  }

  /** Restore the gap above the page after pdf.js aligns it flush. Later zooms preserve that gap. */
  function showPage(current: Session, pageNumber: number) {
    current.viewer.currentPageNumber = pageNumber;
    if (container) container.scrollTop = Math.max(0, container.scrollTop - PAGE_MARGIN);
  }

  /** Fits the whole current page in the area, and shows it. */
  function fitPage(current: Session) {
    fitTo(current, "fit");
    showPage(current, current.viewer.currentPageNumber);
  }

  /**
   * Zooms to `target`, keeping what's under `point` where it is (client pixels; the area's center
   * when null). With `drawingDelay`, as during a gesture, pages stretch and are drawn again once
   * it stops.
   */
  function zoomTo(
    current: Session,
    target: number,
    point: { x: number; y: number } | null,
    drawingDelay?: number,
  ) {
    if (!container) return;
    const from = current.viewer.currentScale;
    const to = roundScale(clampScale(target));
    if (to === roundScale(from)) return;
    const rect = container.getBoundingClientRect();
    const x = (point?.x ?? rect.left + rect.width / 2) - rect.left;
    const y = (point?.y ?? rect.top + rect.height / 2) - rect.top;
    const grow = to / from - 1;
    setFit(null);
    current.viewer.updateScale({
      scaleFactor: to / from,
      drawingDelay,
      pan: [-x * grow, -y * grow],
    });
  }

  /** Zooms by `factor` at `point`, gathering factors too small to change the zoom on their own. */
  function zoomBy(current: Session, factor: number, point: { x: number; y: number }) {
    const from = current.viewer.currentScale;
    const wanted = clampScale(from * factor * leftoverZoom.current);
    if (roundScale(wanted) === roundScale(from)) {
      leftoverZoom.current = wanted / from;
      return;
    }
    leftoverZoom.current = 1;
    zoomTo(current, wanted, point, GESTURE_DRAW_DELAY);
  }

  const step = (direction: 1 | -1) => {
    if (!session || scale === null) return;
    zoomTo(session, clampScale(stepScale(scale, steps, direction)), null);
  };

  /** Goes to page `target`, kept within the PDF, and says which page it is. */
  function goToPage(target: number) {
    if (!session) return;
    const next = Math.min(Math.max(1, Math.round(target)), session.viewer.pagesCount);
    showPage(session, next);
    setAnnouncement(`Page ${next} of ${session.viewer.pagesCount}`);
  }

  const onPagesInit = useEffectEvent((current: Session) => {
    // Another file of the same item, with another page count, opens afresh.
    const placed = tabPlace.kept();
    const place = placed?.pages === current.viewer.pagesCount ? placed.place : null;
    const zoom = place
      ? (place.fit ?? place.scale)
      : typeof opening === "number"
        ? opening / 100
        : opening;
    // Until the area has a size to fit, pages are drawn at 100%.
    if (typeof zoom === "number") current.viewer.currentScale = clampScale(zoom);
    else if (!fitTo(current, zoom)) current.viewer.currentScale = 1;
    showPage(current, place?.page ?? 1);
  });

  const onPageChanging = useEffectEvent((pageNumber: number, pagesCount: number) => {
    setPage(pageNumber);
    if (performance.now() - linkClickedAt.current < LINK_PAGE_CHANGE_MS) {
      linkClickedAt.current = Number.NEGATIVE_INFINITY;
      setAnnouncement(`Page ${pageNumber} of ${pagesCount}`);
    }
  });

  const drawnNow = useEffectEvent(onDrawn);
  const failedNow = useEffectEvent(onFailed);

  // Loads pdf.js and the PDF into a viewer of their own, and tears both down when done.
  useEffect(() => {
    if (!container || !pagesElement) return;
    const abort = new AbortController();
    let destroy: (() => void) | null = null;
    void (async () => {
      const lib = await loadPdfJs().catch(() => null);
      if (abort.signal.aborted) return;
      if (!lib) {
        failedNow(null);
        return;
      }
      const { pdfjs, viewer: web } = lib;
      const eventBus = new web.EventBus();
      const linkService = new web.PDFLinkService({
        eventBus,
        externalLinkTarget: web.LinkTarget.BLANK,
      });
      const findController = new web.PDFFindController({ eventBus, linkService });
      // `abortSignal` stops the viewer watching the area's size and scrolling; pdf.js reads it,
      // though its types leave it out.
      const options = {
        container,
        viewer: pagesElement,
        eventBus,
        linkService,
        findController,
        annotationMode: pdfjs.AnnotationMode.ENABLE,
        pageColors: pageColors ?? undefined,
        abortSignal: abort.signal,
      };
      const viewer = new web.PDFViewer(options);
      linkService.setViewer(viewer);
      const task = pdfjs.getDocument({ url: src, ...PDF_ASSET_URLS });
      destroy = () => {
        viewer.setDocument(null);
        void task.destroy();
      };
      const current: Omit<Session, "doc"> = {
        viewer,
        eventBus,
        cssUnits: pdfjs.PixelsPerInch.PDF_TO_CSS_UNITS,
      };
      let drawn = false;
      const on = (name: string, listener: (event: unknown) => void) =>
        eventBus.on(name, listener, { signal: abort.signal });
      on("pagechanging", (event) => {
        if (isRecord(event) && typeof event.pageNumber === "number") {
          onPageChanging(event.pageNumber, viewer.pagesCount);
        }
      });
      on("scalechanging", (event) => {
        if (isRecord(event) && typeof event.scale === "number") setScale(event.scale);
      });
      on("pagerendered", () => {
        if (drawn) return;
        drawn = true;
        drawnNow();
      });
      const onMatches = (event: unknown, notFound: boolean | null) => {
        if (!isRecord(event) || !isRecord(event.matchesCount)) return;
        const { current: at, total } = event.matchesCount;
        if (typeof at !== "number" || typeof total !== "number") return;
        setMatches((previous) => ({
          current: at,
          total,
          notFound: notFound ?? (total === 0 && previous.notFound),
        }));
      };
      on("updatefindmatchescount", (event) => onMatches(event, null));
      on("updatefindcontrolstate", (event) => {
        if (!isRecord(event)) return;
        onMatches(event, event.state === web.FindState.NOT_FOUND);
      });

      let doc: PDFDocumentProxy;
      try {
        doc = await task.promise;
      } catch (error) {
        if (abort.signal.aborted) return;
        failedNow(
          error instanceof pdfjs.PasswordException
            ? "The file is locked with a password."
            : error instanceof pdfjs.InvalidPDFException
              ? "The file is damaged."
              : null,
        );
        return;
      }
      if (abort.signal.aborted) return;
      const ready: Session = { ...current, doc };
      on("pagesinit", () => onPagesInit(ready));
      viewer.setDocument(doc);
      linkService.setDocument(doc);
      setSession(ready);

      // A pinch zooms at its center, and two fingers move the pages; one finger scrolls.
      new pdfjs.TouchManager({
        container,
        signal: abort.signal,
        onPinching: (
          origin: [number, number],
          before: number,
          after: number,
          dx: number,
          dy: number,
        ) => {
          if (before > 0) zoomBy(ready, after / before, { x: origin[0], y: origin[1] });
          container.scrollBy(-dx, -dy);
        },
        onPanning: (dx: number, dy: number) => container.scrollBy(-dx, -dy),
      });
    })().catch(() => {
      // Anything else that stops the reader, such as a browser too old for pdf.js, shows the card.
      if (!abort.signal.aborted) failedNow(null);
    });
    return () => {
      abort.abort();
      destroy?.();
      setSession(null);
    };
  }, [container, pagesElement, src, pageColors]);

  // The controls show as the PDF opens, however long it took, until they've been idle a while.
  const { poke } = idle;
  useEffect(() => {
    if (session) poke();
  }, [session, poke]);

  // `tabPlace.keep` keeps only while the tab is open, so a closed tab's place, forgotten as it
  // closes, stays forgotten while the reader is still drawn.
  useEffect(() => {
    if (!session || scale === null) return;
    tabPlace.keep({ pages: session.viewer.pagesCount, place: { page, scale, fit } });
  }, [session, page, scale, fit, tabPlace]);

  // Follows the fit mode as the area changes size, and keeps the frame's width for compact controls.
  const onResize = useEffectEvent(() => {
    if (root) setWidth(root.clientWidth);
    if (session && fit) fitTo(session, fit);
  });
  useLayoutEffect(() => {
    if (!root || !container) return;
    onResize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => onResize());
    observer.observe(root);
    observer.observe(container);
    return () => observer.disconnect();
  }, [root, container]);

  // The zoom, read out once it settles; not when the PDF opens.
  const percent = scale === null ? null : zoomPercent(scale);
  const announced = useRef<number | null>(null);
  useEffect(() => {
    if (percent === null) return;
    if (announced.current === null) {
      announced.current = percent;
      return;
    }
    if (announced.current === percent) return;
    const timer = window.setTimeout(() => {
      announced.current = percent;
      setAnnouncement(`Zoom ${percent}%`);
    }, ANNOUNCE_DELAY);
    return () => window.clearTimeout(timer);
  }, [percent]);

  // The search's count, shown and, once it settles, read out.
  const searching = searchOpen && query.trim() !== "";
  const count = !searching
    ? ""
    : matches.total > 0
      ? `${matches.current} of ${matches.total}`
      : matches.notFound
        ? "No matches"
        : "";
  useEffect(() => {
    if (count === "") return;
    const timer = window.setTimeout(
      () => setAnnouncement(count === "No matches" ? count : `Match ${count}`),
      ANNOUNCE_DELAY,
    );
    return () => window.clearTimeout(timer);
  }, [count]);

  function find(text: string, again: boolean, previous = false) {
    session?.eventBus.dispatch("find", {
      source: null,
      type: again ? "again" : "",
      query: text,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    });
  }

  function openSearch() {
    setSearchOpen(true);
    searchField.current?.focus();
  }

  // The search field takes focus as the search row opens.
  useEffect(() => {
    if (searchOpen) searchField.current?.focus();
  }, [searchOpen]);

  function closeSearch() {
    session?.eventBus.dispatch("findbarclose", { source: null });
    setSearchOpen(false);
    setQuery("");
    setMatches(NO_MATCHES);
    (searchButton.current ?? frame)?.focus();
  }

  const onWheel = useEffectEvent((event: WheelEvent) => {
    idle.poke();
    if (!session || !container) return;
    if (!(event.ctrlKey || event.metaKey || mouseWheel === "zoom")) return;
    // Zoom in proportion to the turn or pinch, at the pointer; the page never zooms instead.
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1;
    const factor = Math.min(
      WHEEL_ZOOM_LIMIT,
      Math.max(1 / WHEEL_ZOOM_LIMIT, Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE)),
    );
    zoomBy(session, factor, { x: event.clientX, y: event.clientY });
  });

  useEffect(() => {
    if (!container) return;
    const listener = (event: WheelEvent) => onWheel(event);
    container.addEventListener("wheel", listener, { passive: false });
    return () => container.removeEventListener("wheel", listener);
  }, [container]);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    idle.poke();
    // Only keys in the frame itself or the pages: keys in the controls stay there.
    const inPages = event.target instanceof Node && container?.contains(event.target);
    if (!session || !container || (event.target !== frame && !inPages)) return;
    const far = event.shiftKey;
    const across = far ? container.clientWidth * FAR_PAN : ARROW_PAN;
    const down = far ? container.clientHeight * FAR_PAN : ARROW_PAN;
    const screen = container.clientHeight * FAR_PAN;
    const scroll = (left: number, top: number) => container.scrollBy({ left, top });
    const command = viewerCommand(event);
    if (command) {
      event.preventDefault();
      switch (command) {
        case "preview.zoomIn":
          return step(1);
        case "preview.zoomOut":
          return step(-1);
        case "preview.actualSize":
          return zoomTo(session, 1, null);
        case "preview.fit":
          return fitPage(session);
        case "preview.panLeft":
          return scroll(-across, 0);
        case "preview.panRight":
          return scroll(across, 0);
        case "preview.panUp":
          return scroll(0, -down);
        case "preview.panDown":
          return scroll(0, down);
      }
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const keys: Record<string, () => void> = {
      PageDown: () => scroll(0, screen),
      PageUp: () => scroll(0, -screen),
      Home: () => container.scrollTo({ top: 0 }),
      End: () => container.scrollTo({ top: container.scrollHeight }),
    };
    const run = keys[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  });

  useEffect(() => {
    if (!frame) return;
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    frame.addEventListener("keydown", listener);
    return () => frame.removeEventListener("keydown", listener);
  }, [frame]);

  // A link to another page in the PDF says which page it went to.
  useEffect(() => {
    if (!pagesElement) return;
    const listener = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(".annotationLayer a")) {
        linkClickedAt.current = performance.now();
      }
    };
    pagesElement.addEventListener("click", listener, { capture: true });
    return () => pagesElement.removeEventListener("click", listener, { capture: true });
  }, [pagesElement]);

  const shown = (id: PdfControlId) => !compact && shownControls.includes(id);
  const downloadUrl = rawUrl(nest.id, item.path, { download: true, entry: entryFor(item.path) });

  const pageButton = (direction: 1 | -1) => (
    <InfoTooltip
      label={direction === 1 ? "Go to next page" : "Go to previous page"}
      side={tooltipSide}
      wrapTrigger
    >
      <Button
        variant="ghost"
        size="icon-control"
        aria-label={direction === 1 ? "Go to next page" : "Go to previous page"}
        disabled={direction === 1 ? page >= pages : page <= 1}
        onClick={() => goToPage(page + direction)}
      >
        <UiIcon
          icon={direction === 1 ? "ui.viewer.page.next" : "ui.viewer.page.previous"}
          size={16}
        />
      </Button>
    </InfoTooltip>
  );

  const before = (
    <>
      {shown("pages") && pageButton(-1)}
      <PageField page={page} pages={pages} onGo={goToPage} />
      {shown("pages") && pageButton(1)}
    </>
  );

  const after = (
    <>
      {shown("search") && (
        <InfoTooltip label="Search" side={tooltipSide}>
          <Button
            ref={searchButton}
            variant="ghost"
            size="icon-control"
            aria-label="Search"
            onClick={openSearch}
          >
            <UiIcon icon="ui.viewer.search" size={16} />
          </Button>
        </InfoTooltip>
      )}
      {shown("thumbnails") && (
        <InfoTooltip label="Show thumbnails" side={tooltipSide}>
          <Button
            variant="ghost"
            size="icon-control"
            aria-label="Show thumbnails"
            aria-pressed={thumbnailsOpen}
            onClick={() => setThumbnailsOpen((open) => !open)}
            className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          >
            <UiIcon icon="ui.viewer.thumbnails" size={16} />
          </Button>
        </InfoTooltip>
      )}
      {shown("download") && (
        <InfoTooltip label="Download" side={tooltipSide}>
          <Button variant="ghost" size="icon-control" asChild>
            <a href={downloadUrl} download aria-label="Download">
              <UiIcon icon="ui.viewer.download" size={16} />
            </a>
          </Button>
        </InfoTooltip>
      )}
    </>
  );

  const hidden = (id: PdfControlId) => !shown(id);
  const moreItems = PDF_CONTROL_IDS.some(hidden) ? (
    <>
      {hidden("pages") && (
        <>
          <DropdownMenuItem disabled={page <= 1} onSelect={() => goToPage(page - 1)}>
            Go to previous page
          </DropdownMenuItem>
          <DropdownMenuItem disabled={page >= pages} onSelect={() => goToPage(page + 1)}>
            Go to next page
          </DropdownMenuItem>
        </>
      )}
      {hidden("search") && <DropdownMenuItem onSelect={openSearch}>Search</DropdownMenuItem>}
      {hidden("thumbnails") && (
        <DropdownMenuCheckboxItem checked={thumbnailsOpen} onCheckedChange={setThumbnailsOpen}>
          Show thumbnails
        </DropdownMenuCheckboxItem>
      )}
      {hidden("download") && (
        <DropdownMenuItem asChild>
          <a href={downloadUrl} download>
            Download
          </a>
        </DropdownMenuItem>
      )}
    </>
  ) : undefined;

  const controls = session && scale !== null && pages > 0 && (
    <PreviewControls
      position={position}
      layout={layout}
      shown={idle.shown || searchOpen}
      compact={compact}
      scale={scale}
      presets={PDF_PRESETS}
      atMin={scale <= MIN_SCALE + 1e-6}
      atMax={scale >= MAX_SCALE - 1e-6}
      before={before}
      after={after}
      moreItems={moreItems}
      onStep={step}
      onZoom={(target) => zoomTo(session, target, null)}
      onFit={(mode) => (mode === "fit-width" ? fitTo(session, "fit-width") : fitPage(session))}
      hold={idle.hold}
    />
  );

  const searchRow = searchOpen && (
    <SearchRow
      fieldRef={searchField}
      query={query}
      count={count}
      canFind={searching && matches.total > 0}
      tooltipSide={top === docked ? "bottom" : "top"}
      className={
        docked
          ? undefined
          : cn("absolute z-10 max-w-[calc(100%-2rem)]", SEARCH_POSITION_CLASSES[position])
      }
      onQuery={(text) => {
        setQuery(text);
        find(text, false);
      }}
      onFind={(previous) => find(query, true, previous)}
      onClose={closeSearch}
    />
  );
  const dockedBar = (children: React.ReactNode, edge: "top" | "bottom") => (
    <div
      className={cn(
        "bg-background flex shrink-0 px-(--viewer-dock-padding-x) py-(--viewer-dock-padding-y)",
        edge === "top" ? "border-b" : "border-t",
        justifyClass(position),
      )}
    >
      {children}
    </div>
  );

  return (
    <div
      ref={setRoot}
      className="absolute inset-0 flex flex-col"
      onPointerMove={(event) => {
        if (event.pointerType === "mouse") idle.poke();
      }}
      onPointerDown={() => idle.poke()}
    >
      {docked && top && controls}
      {docked && top && searchRow && dockedBar(searchRow, "top")}
      <div className="relative flex min-h-0 flex-1">
        {thumbnailsOpen && session && (
          <Thumbnails
            doc={session.doc}
            current={page}
            pageColors={pageColors}
            overlay={compact}
            onPick={(pageNumber) => {
              goToPage(pageNumber);
              if (compact) setThumbnailsOpen(false);
            }}
          />
        )}
        <div className="relative min-w-0 flex-1">
          {/* `isolate` keeps pdf.js's layers, some raised, under the controls. */}
          <div ref={setContainer} className="nido-pdf absolute inset-0 isolate overflow-auto">
            <div ref={setPagesElement} className="pdfViewer" />
          </div>
          {!docked && controls}
          {!docked && searchRow}
        </div>
      </div>
      {docked && !top && searchRow && dockedBar(searchRow, "bottom")}
      {docked && !top && controls}
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}

/**
 * Enter goes to the typed page, which `onGo` keeps within the PDF. ↑ and ↓ go to the next and
 * previous page. Escape, or leaving the field, puts the page back.
 */
function PageField({
  page,
  pages,
  onGo,
}: {
  page: number;
  pages: number;
  onGo(page: number): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      const typed = Number.parseInt(draft ?? "", 10);
      if (Number.isFinite(typed)) onGo(typed);
      setDraft(null);
    } else if (event.key === "Escape") {
      setDraft(null);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      setDraft(null);
      onGo(page + (event.key === "ArrowUp" ? 1 : -1));
    }
  }

  return (
    <span className="flex items-center gap-(--page-field-gap) pr-(--page-field-gap) text-sm tabular-nums">
      <input
        role="spinbutton"
        aria-label="Page number"
        aria-valuemin={1}
        aria-valuemax={pages}
        aria-valuenow={page}
        aria-valuetext={`Page ${page} of ${pages}`}
        inputMode="numeric"
        autoComplete="off"
        value={draft ?? String(page)}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => setDraft(null)}
        onKeyDown={onKeyDown}
        style={{ width: `${String(pages).length + 2}ch` }}
        className="rounded-control hover:bg-accent focus-visible:ring-ring h-(--control-size) bg-transparent text-center outline-none focus-visible:ring-(length:--focus-ring-width)"
      />
      <span aria-hidden className="text-muted-foreground whitespace-nowrap">
        / {pages}
      </span>
    </span>
  );
}

/** Enter finds the next match, Shift+Enter the previous one, and Escape closes the search. */
function SearchRow({
  fieldRef,
  query,
  count,
  canFind,
  tooltipSide,
  className,
  onQuery,
  onFind,
  onClose,
}: {
  fieldRef: RefObject<HTMLInputElement | null>;
  query: string;
  count: string;
  canFind: boolean;
  tooltipSide: "top" | "bottom";
  className?: string;
  onQuery(text: string): void;
  onFind(previous: boolean): void;
  onClose(): void;
}) {
  const buttons = [
    { label: "Find previous", shortcut: "Shift+Enter", icon: "ui.find.previous", previous: true },
    { label: "Find next", shortcut: "Enter", icon: "ui.find.next", previous: false },
  ] as const;
  return (
    <div
      role="search"
      className={cn(
        "flex items-center gap-(--viewer-bar-gap) p-(--viewer-bar-padding)",
        className && ["nido-floating-surface rounded-surface", className],
      )}
    >
      <input
        ref={fieldRef}
        aria-label="Search text"
        placeholder="Search"
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onFind(event.shiftKey);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
        className="rounded-control focus-visible:ring-ring h-(--control-size) w-48 min-w-0 border-(length:--control-border-width) border-(--field-edge) bg-transparent px-(--viewer-text-padding-x) text-sm outline-none focus-visible:ring-(length:--focus-ring-width)"
      />
      <span className="text-muted-foreground px-(--viewer-text-padding-x) text-sm whitespace-nowrap tabular-nums">
        {count}
      </span>
      {buttons.map((button) => (
        <InfoTooltip
          key={button.label}
          label={button.label}
          shortcut={button.shortcut}
          side={tooltipSide}
          wrapTrigger
        >
          <Button
            variant="ghost"
            size="icon-control"
            aria-label={button.label}
            disabled={!canFind}
            onClick={() => onFind(button.previous)}
          >
            <UiIcon icon={button.icon} size={16} />
          </Button>
        </InfoTooltip>
      ))}
      <InfoTooltip label="Close search" shortcut="Esc" side={tooltipSide}>
        <Button variant="ghost" size="icon-control" aria-label="Close search" onClick={onClose}>
          <UiIcon icon="ui.find.close" size={16} />
        </Button>
      </InfoTooltip>
    </div>
  );
}

/**
 * One button per page, with the current one marked and kept in view. Each page is drawn as it
 * scrolls near view. `overlay`, for a narrow area, lays them over the pages.
 */
function Thumbnails({
  doc,
  current,
  pageColors,
  overlay,
  onPick,
}: {
  doc: PDFDocumentProxy;
  current: number;
  pageColors: PageColors | null;
  overlay: boolean;
  onPick(page: number): void;
}) {
  const [nav, setNav] = useState<HTMLElement | null>(null);
  const [observer, setObserver] = useState<IntersectionObserver | null>(null);
  const draws = useRef(new Map<Element, () => void>());
  const [aspect, setAspect] = useState(LETTER_ASPECT);

  useEffect(() => {
    let live = true;
    void doc
      .getPage(1)
      .then((first) => {
        const { width, height } = first.getViewport({ scale: 1 });
        if (live && height > 0) setAspect(width / height);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [doc]);

  useEffect(() => {
    if (!nav || typeof IntersectionObserver === "undefined") return;
    const watching = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) draws.current.get(entry.target)?.();
        }
      },
      { root: nav, rootMargin: "200px 0px" },
    );
    setObserver(watching);
    return () => {
      watching.disconnect();
      setObserver(null);
    };
  }, [nav]);

  // Keeps the current page's thumbnail in view.
  useEffect(() => {
    const button = nav?.querySelector<HTMLElement>(`[data-page="${current}"]`);
    if (!nav || !button) return;
    const above = button.offsetTop - nav.scrollTop;
    const below = above + button.offsetHeight - nav.clientHeight;
    if (above < 0) nav.scrollTop += above;
    else if (below > 0) nav.scrollTop += below;
  }, [nav, current]);

  return (
    <nav
      ref={setNav}
      aria-label="Thumbnails"
      className={cn(
        "bg-background relative w-40 shrink-0 overflow-y-auto border-r",
        overlay && "absolute inset-y-0 left-0 z-[5] shadow-(--thumbnail-list-shadow)",
      )}
    >
      <ol className="flex flex-col items-center gap-(--thumbnail-list-gap) p-(--thumbnail-list-padding)">
        {Array.from({ length: doc.numPages }, (_, index) => (
          <li key={index}>
            <Thumbnail
              doc={doc}
              pageNumber={index + 1}
              current={index + 1 === current}
              aspect={aspect}
              pageColors={pageColors}
              observer={observer}
              draws={draws}
              onPick={onPick}
            />
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Thumbnail({
  doc,
  pageNumber,
  current,
  aspect,
  pageColors,
  observer,
  draws,
  onPick,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  current: boolean;
  aspect: number;
  pageColors: PageColors | null;
  observer: IntersectionObserver | null;
  draws: RefObject<Map<Element, () => void>>;
  onPick(page: number): void;
}) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ownAspect, setOwnAspect] = useState<number | null>(null);

  // Draws the page once it scrolls near view.
  useEffect(() => {
    if (!button || !observer) return;
    let live = true;
    let started = false;
    let task: RenderTask | null = null;
    draws.current.set(button, () => {
      if (started) return;
      started = true;
      void (async () => {
        const pdfPage = await doc.getPage(pageNumber);
        const target = canvas.current;
        if (!live || !target) return;
        const natural = pdfPage.getViewport({ scale: 1 });
        const viewport = pdfPage.getViewport({ scale: THUMBNAIL_WIDTH / natural.width });
        const ratio = window.devicePixelRatio || 1;
        target.width = Math.round(viewport.width * ratio);
        target.height = Math.round(viewport.height * ratio);
        setOwnAspect(viewport.width / viewport.height);
        task = pdfPage.render({
          canvas: target,
          viewport,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
          pageColors: pageColors ?? undefined,
        });
        await task.promise;
      })().catch(() => {
        // A thumbnail that can't be drawn stays blank.
      });
    });
    observer.observe(button);
    return () => {
      live = false;
      observer.unobserve(button);
      draws.current.delete(button);
      task?.cancel();
    };
  }, [button, observer, draws, doc, pageNumber, pageColors]);

  return (
    <button
      ref={setButton}
      type="button"
      data-page={pageNumber}
      aria-label={`Page ${pageNumber}`}
      aria-current={current ? "page" : undefined}
      onClick={() => onPick(pageNumber)}
      className="rounded-control focus-visible:ring-ring flex flex-col items-center gap-(--thumbnail-gap) p-(--thumbnail-padding) outline-none focus-visible:ring-(length:--focus-ring-width)"
    >
      <canvas
        ref={canvas}
        aria-hidden
        className={cn("block", current && "outline-ring outline-2 outline-offset-2")}
        style={{
          width: THUMBNAIL_WIDTH,
          aspectRatio: ownAspect ?? aspect,
          background: pageColors?.background ?? "#ffffff",
        }}
      />
      <span aria-hidden className="text-muted-foreground text-xs tabular-nums">
        {pageNumber}
      </span>
    </button>
  );
}
