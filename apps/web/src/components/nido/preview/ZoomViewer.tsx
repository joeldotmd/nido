import type { ItemSummary } from "@nido/core/content-contract";
import type { NidoSettings } from "@nido/core/settings-contract";
import { VIDEO_CONTROLS_DEFAULT } from "@nido/core/setting-choices";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { viewerCommand } from "../keyboard-shortcuts";
import { formatItemSize } from "../item-labels";
import { tabPart, useTabPart } from "../tab-places";
import {
  PreviewControls,
  type ControlContext,
  type ControlPart,
  type Readout,
  type ZoomControl,
} from "./PreviewControls";
import { usePreviewFrame } from "./PreviewFrame";
import { useIdleControls } from "./use-idle-controls";
import {
  atZoomLimit,
  canPan,
  clampPan,
  fitView,
  isActualSize,
  openingView,
  panBy,
  stepScale,
  zoomPercent,
  zoomTo,
  type FitMode,
  type Point,
  type Size,
  type ZoomView,
} from "./zoom-math";

/** How the file is placed in the area once its view is known. */
export type FilePlacement = { className: string; style: CSSProperties };

type ZoomKind = "image" | "svg" | "video";

/** A video's part in its viewer: whether it plays, its keys, and its controls. */
export type MediaViewer = {
  /** Controls hide while idle only while it plays. */
  playing: boolean;
  /**
   * Runs the media key `event` presses, if any, before the viewer's own keys, and says what
   * changed through `announce`. True when it was a media key.
   */
  onKey(event: KeyboardEvent, announce: (text: string) => void): boolean;
  /** The controls before the zoom controls, and after them. */
  parts(context: ControlContext): { lead: ControlPart[]; trail: ControlPart[] };
};

/** Below this width the controls keep only their essentials, with the rest in More controls. */
export const COMPACT_WIDTH = 560;
/** The margin between the frame's edges and the area a file fits in (`inset-4`). */
const AREA_MARGIN = 16;
/** Over video, the controls are at least this wide, in CSS pixels, however small the video. */
const OVER_VIDEO_MIN_WIDTH = 320;
/** How far an arrow key pans, in CSS pixels; with Shift, this share of the area. */
const ARROW_PAN = 40;
const SHIFT_ARROW_PAN = 0.8;
/** How much the wheel zooms per pixel it turns, and the most one turn can zoom by. */
const WHEEL_ZOOM_RATE = 0.01;
const WHEEL_ZOOM_LIMIT = 1.25;
/** Alt with the wheel pans this many times faster. */
const FAST_WHEEL = 3;
/** A touch that moves less than this, in CSS pixels, is a tap. */
const TAP_SLOP = 10;
/** Two taps this close together, in milliseconds and CSS pixels, are a double tap. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP = 30;
/** How long the zoom must stay before it's announced, in milliseconds. */
const ANNOUNCE_DELAY = 500;

const PIXELATED_FROM: Record<NidoSettings["preview.pixelatedFrom"], number> = {
  "from-200": 2,
  "from-300": 3,
  "from-400": 4,
  never: Number.POSITIVE_INFINITY,
};

/** `area`'s size inside its padding, or null until it has one. */
export function useAreaSize(area: HTMLElement | null): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
    if (!area) return;
    function measure() {
      if (!area) return;
      const { clientWidth: width, clientHeight: height } = area;
      setSize((current) => {
        if (width <= 0 || height <= 0) return null;
        return current?.width === width && current.height === height ? current : { width, height };
      });
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [area]);
  return size;
}

/** The file's dimensions and its size on disk, as the controls show and read them. */
function readoutOf(file: Size, size: number | null): Readout {
  const width = Math.round(file.width);
  const height = Math.round(file.height);
  if (size === null)
    return { text: `${width} × ${height}`, spoken: `${width} by ${height} pixels` };
  const bytes = formatItemSize(size);
  return {
    text: `${width} × ${height} · ${bytes}`,
    spoken: `${width} by ${height} pixels, ${bytes}`,
  };
}

/**
 * Where Over video controls go: along the bottom edge of the part of the video in view, or its top
 * edge when `top`, at least `OVER_VIDEO_MIN_WIDTH` wide and within the frame.
 */
function overVideoStyle(view: ZoomView, file: Size, area: Size, top: boolean): CSSProperties {
  const frame = { width: area.width + 2 * AREA_MARGIN, height: area.height + 2 * AREA_MARGIN };
  const width = file.width * view.scale;
  const height = file.height * view.scale;
  const centerX = frame.width / 2 + view.x;
  const centerY = frame.height / 2 + view.y;
  const left = Math.max(0, centerX - width / 2);
  const right = Math.min(frame.width, centerX + width / 2);
  const shownWidth = Math.min(frame.width, Math.max(OVER_VIDEO_MIN_WIDTH, right - left));
  const barLeft = Math.min(
    frame.width - shownWidth,
    Math.max(0, (left + right) / 2 - shownWidth / 2),
  );
  const edge = top
    ? { top: Math.max(0, centerY - height / 2) }
    : { bottom: Math.max(0, frame.height - (centerY + height / 2)) };
  return { left: barLeft, width: shownWidth, ...edge };
}

/** The view each tab's file was left at, with the file's size then. */
export const zoomPlaces = tabPart<{ file: Size; view: ZoomView }>();

const sameView = (left: ZoomView, right: ZoomView) =>
  left.scale === right.scale && left.x === right.x && left.y === right.y && left.fit === right.fit;

/**
 * A file that zooms and moves in Preview's frame. It opens at Opening zoom, or where it was left
 * while its tab stays open, and follows its fit mode when the area changes size. Ctrl or ⌘ with the
 * wheel, and a pinch, zoom at the pointer. A dragged file never leaves view. A tap shows or hides
 * the controls, and a double tap switches between Fit and 100%.
 *
 * A video passes `media`: its keys run first, and its controls hide while idle only while it plays.
 * `file` is null until the file's size is known, and for a file with none, which shows as the
 * browser draws it, without controls. `renderFile` gets null until the view is known.
 */
export function ZoomViewer({
  item,
  kind,
  file,
  media = null,
  renderFile,
}: {
  item: ItemSummary;
  kind: ZoomKind;
  file: Size | null;
  media?: MediaViewer | null;
  renderFile(placement: FilePlacement | null): ReactNode;
}) {
  const { snapshot } = useSettings();
  const values = snapshot?.values;
  const position = values?.["preview.controlsPosition"] ?? "bottom-center";
  const chosenLayout = values?.["preview.controlsLayout"] ?? "floating";
  // Over video is for videos; any other file's controls float.
  const layout = chosenLayout === "over-video" && !media ? "floating" : chosenLayout;
  const shownControls: readonly string[] =
    values?.["preview.controls"][kind] ?? (kind === "video" ? VIDEO_CONTROLS_DEFAULT : ["size"]);
  const opening =
    values?.["preview.openingZoom"][kind] ?? (kind === "svg" ? "fit" : "fit-if-larger");
  const steps = values?.["preview.zoomSteps"] ?? "standard";
  const mouseWheel = values?.["preview.mouseWheel"] ?? "pan";
  const doubleClick = values?.["preview.mouseDoubleClick"] ?? "fit-or-actual-size";
  const animateZoom = values?.["preview.animateZoom"] ?? true;
  const pixelatedFrom = PIXELATED_FROM[values?.["preview.pixelatedFrom"] ?? "from-300"];
  const docked = layout === "docked";

  const place = useTabPart(zoomPlaces, item.id ?? item.path);
  const frame = usePreviewFrame();
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [areaElement, setAreaElement] = useState<HTMLDivElement | null>(null);
  // The room a video's controls needed when they last didn't fit. With less, the bar keeps only
  // its essentials, so it doesn't switch back and forth. Showing other controls starts afresh.
  const [crowded, setCrowded] = useState<{ controls: string; room: number } | null>(null);
  const area = useAreaSize(areaElement);
  const [state, setState] = useState<{ view: ZoomView; animate: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const idle = useIdleControls({
    enabled:
      !docked && (values?.["preview.hideControlsWhenIdle"] ?? true) && (media?.playing ?? true),
    delayMs: (values?.["preview.hideControlsDelay"] ?? 2) * 1000,
  });

  // Opens the view once the file and area have sizes, then keeps it fitting, or in view, as they
  // change.
  useLayoutEffect(() => {
    if (!file || !area) return;
    setState((current) => {
      if (!current) {
        // A view that followed a fit mode fits again; another file of the same item opens afresh.
        const placed = place.kept();
        const kept =
          placed?.file.width === file.width && placed.file.height === file.height
            ? placed.view
            : null;
        const view = kept
          ? kept.fit
            ? fitView(kept.fit, file, area)
            : clampPan(kept, file, area)
          : openingView(opening, file, area);
        return { view, animate: false };
      }
      const { view } = current;
      const next = view.fit ? fitView(view.fit, file, area) : clampPan(view, file, area);
      return sameView(next, view) ? current : { view: next, animate: false };
    });
  }, [file, area, place, opening]);

  const view = state?.view ?? null;
  // `place.keep` keeps only while the tab is open, so a closed tab's view, forgotten as it closes,
  // stays forgotten while the viewer is still drawn.
  useEffect(() => {
    if (view && file) place.keep({ file, view });
  }, [view, file, place]);

  // The zoom, read out once it settles; not when the file opens.
  const percent = view ? zoomPercent(view.scale) : null;
  // Each announcement is a new element, so saying the same thing again is read again.
  const [announcement, setAnnouncement] = useState({ text: "", count: 0 });
  const announce = (text: string) =>
    setAnnouncement((current) => ({ text, count: current.count + 1 }));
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
      announce(`Zoom ${percent}%`);
    }, ANNOUNCE_DELAY);
    return () => window.clearTimeout(timer);
  }, [percent]);

  /** Moves to the view `next` gives from the current one; `animate` for button and key zooms. */
  function update(next: (view: ZoomView, file: Size, area: Size) => ZoomView, animate: boolean) {
    if (!file || !area) return;
    setState((current) => (current ? { view: next(current.view, file, area), animate } : current));
  }

  const step = (direction: 1 | -1, point: Point | null = null) =>
    update(
      (view, file, area) =>
        zoomTo(view, stepScale(view.scale, steps, direction), point, file, area),
      true,
    );

  /** Fit, or 100% at `point` when it isn't there yet. */
  const fitOrActualSize = (point: Point | null) =>
    update(
      (view, file, area) =>
        isActualSize(view) ? fitView("fit", file, area) : zoomTo(view, 1, point, file, area),
      true,
    );

  const pointIn = (clientX: number, clientY: number): Point | null => {
    if (!areaElement) return null;
    const rect = areaElement.getBoundingClientRect();
    return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
  };

  const onWheel = useEffectEvent((event: WheelEvent) => {
    idle.poke();
    if (!view || !file || !area) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.height : 1;
    if (event.ctrlKey || event.metaKey || mouseWheel === "zoom") {
      // Zoom in proportion to the turn or pinch, at the pointer; the page never zooms instead.
      event.preventDefault();
      const factor = Math.min(
        WHEEL_ZOOM_LIMIT,
        Math.max(1 / WHEEL_ZOOM_LIMIT, Math.exp(-event.deltaY * unit * WHEEL_ZOOM_RATE)),
      );
      const point = pointIn(event.clientX, event.clientY);
      update((view, file, area) => zoomTo(view, view.scale * factor, point, file, area), false);
      return;
    }
    let dx = event.deltaX * unit;
    let dy = event.deltaY * unit;
    if (event.shiftKey && dx === 0) [dx, dy] = [dy, 0];
    if (event.altKey) [dx, dy] = [dx * FAST_WHEEL, dy * FAST_WHEEL];
    const next = panBy(view, -dx, -dy, file, area);
    if (next.x === view.x && next.y === view.y) return;
    event.preventDefault();
    setState({ view: next, animate: false });
  });

  useEffect(() => {
    if (!surface) return;
    const listener = (event: WheelEvent) => onWheel(event);
    surface.addEventListener("wheel", listener, { passive: false });
    return () => surface.removeEventListener("wheel", listener);
  }, [surface]);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    idle.poke();
    // Only the frame's own keys: a key in the controls stays with them.
    if (event.target !== frame) return;
    if (media?.onKey(event, announce)) {
      event.preventDefault();
      return;
    }
    if (!view || !area) return;
    const command = viewerCommand(event);
    if (!command) return;
    const far = event.shiftKey;
    const pan = (dx: number, dy: number) =>
      update((view, file, area) => panBy(view, dx, dy, file, area), false);
    const across = far ? area.width * SHIFT_ARROW_PAN : ARROW_PAN;
    const down = far ? area.height * SHIFT_ARROW_PAN : ARROW_PAN;
    event.preventDefault();
    switch (command) {
      case "preview.zoomIn":
        return step(1);
      case "preview.zoomOut":
        return step(-1);
      case "preview.actualSize":
        return update((view, file, area) => zoomTo(view, 1, null, file, area), true);
      case "preview.fit":
        return update((_, file, area) => fitView("fit", file, area), true);
      case "preview.panLeft":
        return pan(across, 0);
      case "preview.panRight":
        return pan(-across, 0);
      case "preview.panUp":
        return pan(0, down);
      case "preview.panDown":
        return pan(0, -down);
    }
  });

  useEffect(() => {
    if (!frame) return;
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    frame.addEventListener("keydown", listener);
    return () => frame.removeEventListener("keydown", listener);
  }, [frame]);

  // Pointers down on the file, and the drag, pinch or tap they make.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; center: { x: number; y: number } } | null>(null);
  const tap = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastTap = useRef<{ x: number; y: number; time: number } | null>(null);
  const tapTimer = useRef<number | undefined>(undefined);
  const lastPointer = useRef<string>("mouse");
  useEffect(() => () => window.clearTimeout(tapTimer.current), []);

  const twoPointers = () => {
    const [first, second] = [...pointers.current.values()];
    if (!first || !second) return null;
    return {
      distance: Math.hypot(second.x - first.x, second.y - first.y),
      center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    };
  };

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    lastPointer.current = event.pointerType;
    idle.poke();
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!view || !file || !area) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      tap.current = null;
      pinch.current = twoPointers();
      setDragging(false);
      idle.hold("gesture", true);
      return;
    }
    if (pointers.current.size !== 1) return;
    tap.current =
      event.pointerType === "mouse"
        ? null
        : { x: event.clientX, y: event.clientY, time: event.timeStamp };
    if (canPan(view, file, area)) {
      setDragging(true);
      idle.hold("gesture", true);
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const last = pointers.current.get(event.pointerId);
    if (!last) {
      if (event.pointerType === "mouse") idle.poke();
      return;
    }
    const next = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, next);
    if (tap.current && Math.hypot(next.x - tap.current.x, next.y - tap.current.y) > TAP_SLOP) {
      tap.current = null;
    }
    if (pinch.current) {
      const now = twoPointers();
      const before = pinch.current;
      if (!now || before.distance === 0) return;
      pinch.current = now;
      const point = pointIn(now.center.x, now.center.y);
      update((view, file, area) => {
        const zoomed = zoomTo(
          view,
          (view.scale * now.distance) / before.distance,
          point,
          file,
          area,
        );
        return panBy(
          zoomed,
          now.center.x - before.center.x,
          now.center.y - before.center.y,
          file,
          area,
        );
      }, false);
      return;
    }
    if (dragging) {
      update(
        (view, file, area) => panBy(view, next.x - last.x, next.y - last.y, file, area),
        false,
      );
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    if (pinch.current && pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size > 0) return;
    setDragging(false);
    idle.hold("gesture", false);
    const down = tap.current;
    tap.current = null;
    if (!down || event.type === "pointercancel") return;
    const previous = lastTap.current;
    if (
      previous &&
      event.timeStamp - previous.time < DOUBLE_TAP_MS &&
      Math.hypot(down.x - previous.x, down.y - previous.y) < DOUBLE_TAP_SLOP
    ) {
      window.clearTimeout(tapTimer.current);
      lastTap.current = null;
      fitOrActualSize(pointIn(down.x, down.y));
      return;
    }
    lastTap.current = { ...down, time: event.timeStamp };
    // Wait to see whether it's a double tap before showing or hiding the controls.
    window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => idle.toggle(), DOUBLE_TAP_MS);
  }

  function onDoubleClick(event: { clientX: number; clientY: number }) {
    // A double tap is handled with the taps.
    if (lastPointer.current !== "mouse") return;
    const point = pointIn(event.clientX, event.clientY);
    if (doubleClick === "fit-or-actual-size") fitOrActualSize(point);
    else if (doubleClick === "zoom-in") step(1, point);
  }

  const placed = view && file && area;
  const placement: FilePlacement | null = placed
    ? {
        className: cn(
          "absolute top-1/2 left-1/2 block max-w-none",
          state?.animate && animateZoom && "nido-motion-fast transition-[width,height,transform]",
        ),
        style: {
          width: `${file.width * view.scale}px`,
          height: `${file.height * view.scale}px`,
          transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px)`,
          imageRendering:
            kind === "image" && view.scale >= pixelatedFrom - 1e-6 ? "pixelated" : undefined,
        },
      }
    : null;
  const draggable = placed ? canPan(view, file, area) : false;

  const zoomSurface = (
    <div
      ref={setSurface}
      data-zoom-surface
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      className={cn(
        "absolute inset-0 touch-none select-none",
        draggable && (dragging ? "cursor-grabbing" : "cursor-grab"),
      )}
    >
      <div
        ref={setAreaElement}
        className={cn(
          "absolute inset-4",
          !placed && "[container-type:size] flex items-center justify-center",
        )}
      >
        {renderFile(placement)}
      </div>
    </div>
  );

  const top = position.startsWith("top");
  const overVideo =
    placed && layout === "over-video" ? overVideoStyle(view, file, area, top) : null;
  const frameWidth = area === null ? 0 : area.width + 2 * AREA_MARGIN;
  // How wide the bar can be: the video's width over a video, or else the frame's.
  const room = typeof overVideo?.width === "number" ? overVideo.width : frameWidth;
  const controlsKey = `${layout} ${shownControls.join(" ")}`;
  const neededRoom = crowded?.controls === controlsKey ? crowded.room : 0;
  const compact = area !== null && (frameWidth < COMPACT_WIDTH || room < neededRoom);
  const controls = placed && (
    <PreviewControls
      position={position}
      layout={layout}
      shown={idle.shown}
      compact={compact}
      scale={view.scale}
      atMin={atZoomLimit(view.scale, -1)}
      atMax={atZoomLimit(view.scale, 1)}
      readout={media ? null : readoutOf(file, item.size)}
      showReadout={shownControls.includes("size")}
      // A video keeps only its essentials in a narrow area, and the zoom controls it shows.
      zoomInBar={
        media ? (control: ZoomControl) => !compact && shownControls.includes(control) : undefined
      }
      media={
        media?.parts({ layout, compact, side: top ? "bottom" : "top", hold: idle.hold }) ?? null
      }
      overVideo={overVideo}
      onCrowded={
        media
          ? (lacking) => {
              // Wait for the next render if a resize invalidated the available width.
              if (areaElement && areaElement.clientWidth + 2 * AREA_MARGIN !== frameWidth) return;
              setCrowded({ controls: controlsKey, room: room + Math.ceil(lacking) });
            }
          : undefined
      }
      onStep={(direction) => step(direction)}
      onZoom={(scale) => update((view, file, area) => zoomTo(view, scale, null, file, area), true)}
      onFit={(mode: FitMode) => update((_, file, area) => fitView(mode, file, area), true)}
      hold={idle.hold}
    />
  );
  const live = (
    <div aria-live="polite" className="sr-only">
      <span key={announcement.count}>{announcement.text}</span>
    </div>
  );

  if (!docked) {
    return (
      <>
        {zoomSurface}
        {controls}
        {live}
      </>
    );
  }
  return (
    <div className="absolute inset-0 flex flex-col">
      {top && controls}
      <div className="relative min-h-0 flex-1">{zoomSurface}</div>
      {!top && controls}
      {live}
    </div>
  );
}
