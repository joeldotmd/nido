import { describe, expect, it } from "vitest";
import { foldedCrumbs } from "./breadcrumb-fold";

// The Nest, three folders and the page; "…" is 20px and crumbs sit 4px apart.
const widths = [70, 60, 50, 40, 80];
const whole = 300 + 4 * 4;

describe("foldedCrumbs", () => {
  it("folds nothing when the whole path fits", () => {
    expect(foldedCrumbs(widths, 20, 4, whole)).toBe(0);
    expect(foldedCrumbs(widths, 20, 4, whole - 0.4)).toBe(0);
  });

  it("folds from the Nest, keeping as many of the nearest folders as fit", () => {
    // "…", then the two nearest folders and the page: 20 + 50 + 40 + 80 + 3 gaps.
    expect(foldedCrumbs(widths, 20, 4, 202)).toBe(2);
    expect(foldedCrumbs(widths, 20, 4, 201)).toBe(3);
  });

  it("never keeps the Nest beside the fold", () => {
    // Every folder fits beside "…", but the Nest is wider than "…" was, so it stays folded.
    expect(foldedCrumbs(widths, 20, 4, whole - 1)).toBe(1);
  });

  it("folds every folder when only the page is left, which is then cut", () => {
    expect(foldedCrumbs(widths, 20, 4, 100)).toBe(4);
    expect(foldedCrumbs(widths, 20, 4, 10)).toBe(4);
  });

  it("never folds the Nest's own crumb alone", () => {
    expect(foldedCrumbs([200], 20, 4, 10)).toBe(0);
  });
});
