import { describe, expect, it } from "vitest";
import {
  atZoomLimit,
  canPan,
  clampPan,
  fitScale,
  fitView,
  openingView,
  panBy,
  stepScale,
  svgSize,
  zoomPercent,
  zoomTo,
  type ZoomView,
} from "./zoom-math";

const area = { width: 800, height: 600 };
const large = { width: 3200, height: 1200 };
const small = { width: 200, height: 100 };

describe("fitScale", () => {
  it("fits a large file in the area, keeping its proportions", () => {
    expect(fitScale("fit", large, area)).toBe(0.25);
    expect(fitScale("fit-if-larger", large, area)).toBe(0.25);
    expect(fitScale("fit-width", large, area)).toBe(0.25);
  });

  it("keeps a small file at its own size unless the mode enlarges it", () => {
    expect(fitScale("fit-if-larger", small, area)).toBe(1);
    expect(fitScale("actual-size", small, area)).toBe(1);
    expect(fitScale("fit", small, area)).toBe(4);
  });

  it("fits a tall file's width, past the area's height", () => {
    expect(fitScale("fit-width", { width: 400, height: 4000 }, area)).toBe(2);
    expect(fitScale("fit", { width: 400, height: 4000 }, area)).toBe(0.15);
  });

  it("fills the area past the largest zoom, but not below the smallest", () => {
    expect(fitScale("fit", { width: 10, height: 10 }, area)).toBe(60);
    expect(fitScale("fit-width", { width: 10, height: 10 }, area)).toBe(80);
    expect(fitScale("fit", { width: 100_000, height: 100_000 }, area)).toBe(0.1);
  });
});

describe("fitView", () => {
  it("shows the top of a file taller than the area", () => {
    // 400 × 4000 at 2× is 8000 high in 600: its top meets the area's at y = (8000 − 600) / 2.
    expect(fitView("fit-width", { width: 400, height: 4000 }, area)).toEqual({
      scale: 2,
      x: 0,
      y: 3700,
      fit: "fit-width",
    });
    expect(fitView("fit", large, area)).toMatchObject({ x: 0, y: 0 });
  });
});

describe("openingView", () => {
  it("opens at a fit mode, following it, or at a percent", () => {
    expect(openingView("fit", small, area)).toEqual({ scale: 4, x: 0, y: 0, fit: "fit" });
    expect(openingView(150, small, area)).toEqual({ scale: 1.5, x: 0, y: 0, fit: null });
  });
});

describe("stepScale", () => {
  it("goes through the Standard list, from wherever the zoom is", () => {
    expect(stepScale(1, "standard", 1)).toBe(1.5);
    expect(stepScale(1, "standard", -1)).toBe(0.9);
    expect(stepScale(0.42, "standard", 1)).toBe(0.5);
    expect(stepScale(0.42, "standard", -1)).toBe(0.4);
    expect(stepScale(3, "standard", 1)).toBe(5);
  });

  it("multiplies by 1.1 for Fine and by 2 for Double", () => {
    expect(stepScale(1, "fine", 1)).toBeCloseTo(1.1);
    expect(stepScale(1, "fine", -1)).toBeCloseTo(1 / 1.1);
    expect(stepScale(1, "double", 1)).toBe(2);
    expect(stepScale(1, "double", -1)).toBe(0.5);
  });

  it("stops at the ends of the zoom range", () => {
    expect(stepScale(20, "standard", 1)).toBe(20);
    expect(stepScale(0.1, "standard", -1)).toBe(0.1);
    expect(stepScale(15, "double", 1)).toBe(20);
    expect(stepScale(0.15, "double", -1)).toBe(0.1);
    expect(atZoomLimit(20, 1)).toBe(true);
    expect(atZoomLimit(0.1, -1)).toBe(true);
    expect(atZoomLimit(1, 1)).toBe(false);
  });

  it("stays put stepping in from past the largest zoom, and steps out into the range", () => {
    expect(stepScale(60, "standard", 1)).toBe(60);
    expect(stepScale(60, "fine", 1)).toBe(60);
    expect(stepScale(60, "standard", -1)).toBe(20);
    expect(atZoomLimit(60, 1)).toBe(true);
  });
});

describe("zoomTo", () => {
  it("keeps the point under the pointer where it was", () => {
    const view: ZoomView = { scale: 1, x: 0, y: 0, fit: null };
    const pointer = { x: 200, y: -100 };
    const next = zoomTo(view, 2, pointer, large, area);
    // The file's point under the pointer, in file pixels from its center, is the same after.
    expect((pointer.x - next.x) / next.scale).toBe((pointer.x - view.x) / view.scale);
    expect((pointer.y - next.y) / next.scale).toBe((pointer.y - view.y) / view.scale);
    expect(next.fit).toBeNull();
  });

  it("zooms around the area's center without a pointer, and stays within the range", () => {
    const view = fitView("fit", large, area);
    expect(zoomTo(view, 100, null, large, area)).toEqual({ scale: 20, x: 0, y: 0, fit: null });
  });

  it("doesn't shrink a fit past the largest zoom when zooming in, but zooms out", () => {
    const tiny = { width: 10, height: 10 };
    const view = fitView("fit", tiny, area);
    expect(zoomTo(view, 100, null, tiny, area).scale).toBe(60);
    expect(zoomTo(view, 10, null, tiny, area).scale).toBe(10);
  });

  it("centers a file that ends up smaller than the area", () => {
    const view: ZoomView = { scale: 1, x: 500, y: 0, fit: null };
    expect(zoomTo(view, 0.1, { x: 300, y: 0 }, large, area)).toMatchObject({ x: 0, y: 0 });
  });
});

describe("panning", () => {
  it("moves a file larger than the area until its edge meets the area's", () => {
    const view: ZoomView = { scale: 1, x: 0, y: 0, fit: null };
    // 3200 × 1200 in 800 × 600: 1200 to each side, 300 up and down.
    expect(panBy(view, -5000, 40, large, area)).toMatchObject({ x: -1200, y: 40 });
    expect(panBy(view, 0, 5000, large, area)).toMatchObject({ x: 0, y: 300 });
    expect(canPan(view, large, area)).toBe(true);
  });

  it("keeps a file that fits centered, and doesn't let it be dragged", () => {
    const view = fitView("fit", large, area);
    expect(panBy(view, 100, 100, large, area)).toMatchObject({ x: 0, y: 0 });
    expect(canPan(view, large, area)).toBe(false);
  });

  it("brings a view back in after the area grows", () => {
    const view: ZoomView = { scale: 1, x: -1200, y: 300, fit: null };
    expect(clampPan(view, large, { width: 2400, height: 1200 })).toMatchObject({ x: -400, y: 0 });
  });
});

describe("svgSize", () => {
  it("reads an SVG that has only a viewBox as the viewBox's size", () => {
    const svg =
      '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 12">';
    expect(svgSize(svg)).toEqual({ width: 24, height: 12 });
    expect(svgSize("<svg viewBox='-5,-5,  300,150'></svg>")).toEqual({ width: 300, height: 150 });
  });

  it("takes width and height in pixels, and a missing one from the viewBox", () => {
    expect(svgSize('<svg width="40px" height="30" viewBox="0 0 4 1">')).toEqual({
      width: 40,
      height: 30,
    });
    expect(svgSize('<svg width="200" viewBox="0 0 4 1">')).toEqual({ width: 200, height: 50 });
    expect(svgSize('<svg width="100%" height="2em" viewBox="0 0 4 1">')).toEqual({
      width: 4,
      height: 1,
    });
  });

  it("has no size without a viewBox or pixel lengths", () => {
    expect(svgSize('<svg width="100%">')).toBeNull();
    expect(svgSize('<svg viewBox="0 0 0 10">')).toBeNull();
    expect(svgSize("not an svg")).toBeNull();
  });
});

describe("zoomPercent", () => {
  it("rounds to a whole percent", () => {
    expect(zoomPercent(0.4166)).toBe(42);
    expect(zoomPercent(1)).toBe(100);
  });
});
