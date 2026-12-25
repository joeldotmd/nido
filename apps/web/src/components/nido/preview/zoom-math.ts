import { ZOOM_PERCENT_LIMITS } from "@nido/core/setting-choices";
import type { NidoSettings } from "@nido/core/settings-contract";

/** A width and height in CSS pixels. */
export type Size = { width: number; height: number };

/** A point in CSS pixels, from the area's center. */
export type Point = { x: number; y: number };

/** The ways a file can fit its area, as Opening zoom names them. */
export type FitMode = Exclude<NidoSettings["preview.openingZoom"]["image"], number>;

export type ZoomSteps = NidoSettings["preview.zoomSteps"];

/**
 * `scale` 1 is one file pixel per CSS pixel, and `x` and `y` are the offset of the file's center
 * from the area's. While `fit` names a fit mode, the view follows it when the area changes size;
 * any other zoom clears it.
 */
export type ZoomView = { scale: number; x: number; y: number; fit: FitMode | null };

export const MIN_SCALE = ZOOM_PERCENT_LIMITS.min / 100;
export const MAX_SCALE = ZOOM_PERCENT_LIMITS.max / 100;

/** The Standard zoom steps, in percent. */
export const STANDARD_STEPS = [
  10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 150, 200, 300, 500, 700, 1000, 1500, 2000,
] as const;

/** How much one Fine step multiplies or divides the zoom. */
const FINE_STEP = 1.1;

/** Two zooms this close count as the same, so rounding never skips or repeats a step. */
const SAME_SCALE = 1e-6;

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** The zoom in percent, as the zoom field shows it. */
export function zoomPercent(scale: number): number {
  return Math.round(scale * 100);
}

/**
 * A zoom asked for from `current`, within the zoom range. A view already past the largest zoom (a
 * small file's fit) stays there rather than zooming in by shrinking.
 */
function clampFrom(current: number, scale: number): number {
  return Math.min(Math.max(MAX_SCALE, current), Math.max(MIN_SCALE, scale));
}

/**
 * The scale `mode` gives, no smaller than the smallest zoom. Fit and Fit width fill the area even
 * past the largest zoom, so a small file, such as an SVG with a tiny viewBox, is never left small.
 */
export function fitScale(mode: FitMode, file: Size, area: Size): number {
  const width = area.width / file.width;
  const fit = Math.min(width, area.height / file.height);
  switch (mode) {
    case "fit":
      return Math.max(MIN_SCALE, fit);
    case "fit-width":
      return Math.max(MIN_SCALE, width);
    case "actual-size":
      return 1;
    case "fit-if-larger":
      return clampScale(Math.min(fit, 1));
  }
}

/**
 * Keeps the file in view: a side that fits the area is centered, and a larger one can move only
 * until its edge meets the area's.
 */
export function clampPan(view: ZoomView, file: Size, area: Size): ZoomView {
  const limit = (fileLength: number, areaLength: number) =>
    Math.max(0, (fileLength * view.scale - areaLength) / 2);
  const clamp = (value: number, bound: number) => Math.min(bound, Math.max(-bound, value)) || 0;
  return {
    ...view,
    x: clamp(view.x, limit(file.width, area.width)),
    y: clamp(view.y, limit(file.height, area.height)),
  };
}

/** The view `mode` gives, centered, except that a file taller than the area shows its top. */
export function fitView(mode: FitMode, file: Size, area: Size): ZoomView {
  const scale = fitScale(mode, file, area);
  return { scale, x: 0, y: Math.max(0, (file.height * scale - area.height) / 2), fit: mode };
}

/** The view a file opens at: a fit mode, or a percent. */
export function openingView(
  opening: NidoSettings["preview.openingZoom"]["image"],
  file: Size,
  area: Size,
): ZoomView {
  if (typeof opening === "number") {
    return { scale: clampScale(opening / 100), x: 0, y: 0, fit: null };
  }
  return fitView(opening, file, area);
}

/**
 * The view at `scale`, keeping the file's point under `point` where it is (the area's center when
 * `point` is null), then kept in view.
 */
export function zoomTo(
  view: ZoomView,
  scale: number,
  point: Point | null,
  file: Size,
  area: Size,
): ZoomView {
  const next = clampFrom(view.scale, scale);
  const at = point ?? { x: 0, y: 0 };
  const ratio = next / view.scale;
  return clampPan(
    {
      scale: next,
      x: at.x - (at.x - view.x) * ratio,
      y: at.y - (at.y - view.y) * ratio,
      fit: null,
    },
    file,
    area,
  );
}

/** The view moved by `dx` and `dy` CSS pixels, kept in view. */
export function panBy(view: ZoomView, dx: number, dy: number, file: Size, area: Size): ZoomView {
  return clampPan({ ...view, x: view.x + dx, y: view.y + dy }, file, area);
}

export function canPan(view: ZoomView, file: Size, area: Size): boolean {
  return (
    file.width * view.scale > area.width + SAME_SCALE ||
    file.height * view.scale > area.height + SAME_SCALE
  );
}

/**
 * The scale one step in (`direction` 1) or out (-1) from `scale`, within the zoom range. A step in
 * from past the largest zoom stays put.
 */
export function stepScale(scale: number, steps: ZoomSteps, direction: 1 | -1): number {
  const next = rawStep(scale, steps, direction);
  return direction === 1 ? Math.max(scale, next) : next;
}

function rawStep(scale: number, steps: ZoomSteps, direction: 1 | -1): number {
  switch (steps) {
    case "fine":
      return clampScale(direction === 1 ? scale * FINE_STEP : scale / FINE_STEP);
    case "double":
      return clampScale(direction === 1 ? scale * 2 : scale / 2);
    case "standard": {
      const percent = scale * 100;
      const next =
        direction === 1
          ? STANDARD_STEPS.find((step) => step > percent + SAME_SCALE)
          : STANDARD_STEPS.findLast((step) => step < percent - SAME_SCALE);
      return clampScale(
        (next ?? (direction === 1 ? ZOOM_PERCENT_LIMITS.max : ZOOM_PERCENT_LIMITS.min)) / 100,
      );
    }
  }
}

export function atZoomLimit(scale: number, direction: 1 | -1): boolean {
  return direction === 1 ? scale >= MAX_SCALE - SAME_SCALE : scale <= MIN_SCALE + SAME_SCALE;
}

/** Whether the view is at 100%, one file pixel per CSS pixel. */
export function isActualSize(view: ZoomView): boolean {
  return Math.abs(view.scale - 1) < SAME_SCALE;
}

/** A length attribute in CSS pixels, when it's a plain number or in px; else null. */
function pixelLength(value: string | undefined): number | null {
  const match = value?.trim().match(/^(\d+(?:\.\d+)?|\.\d+)(px)?$/);
  if (!match) return null;
  const length = Number(match[1]);
  return length > 0 ? length : null;
}

/**
 * An SVG's own size from its text: its `width` and `height` in pixels, the missing one from the
 * `viewBox`'s proportions, or else the `viewBox`'s size. Null when it has neither.
 */
export function svgSize(text: string): Size | null {
  const tag = text.match(/<svg\b[^>]*>/i)?.[0];
  if (!tag) return null;
  const attribute = (name: string) =>
    tag
      .match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"))
      ?.slice(1)
      .find((value) => value !== undefined);
  const width = pixelLength(attribute("width"));
  const height = pixelLength(attribute("height"));
  if (width && height) return { width, height };
  const box = attribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const [boxWidth, boxHeight] = box?.length === 4 ? box.slice(2) : [];
  if (!boxWidth || !boxHeight || boxWidth <= 0 || boxHeight <= 0) return null;
  if (width) return { width, height: (width * boxHeight) / boxWidth };
  if (height) return { width: (height * boxWidth) / boxHeight, height };
  return { width: boxWidth, height: boxHeight };
}
