import { describe, expect, it } from "vitest";
import { onScrollbar, type ScrollerBox } from "./scrollbar-hover";

// A 200 × 100 box at (10, 20) with a 1px border and 10px scrollbars at its right and bottom.
const box: ScrollerBox = {
  left: 10,
  top: 20,
  right: 210,
  bottom: 120,
  clientLeft: 1,
  clientTop: 1,
  clientWidth: 188,
  clientHeight: 88,
  borderRight: 1,
  borderBottom: 1,
};

describe("onScrollbar", () => {
  it("finds the vertical scrollbar at the right and the horizontal one at the bottom", () => {
    expect(onScrollbar(box, 204, 50)).toBe(true);
    expect(onScrollbar(box, 100, 115)).toBe(true);
  });

  it("leaves out the content, the border and anywhere outside the box", () => {
    expect(onScrollbar(box, 100, 50)).toBe(false);
    expect(onScrollbar(box, 198, 50)).toBe(false);
    expect(onScrollbar(box, 209.5, 50)).toBe(false);
    expect(onScrollbar(box, 220, 50)).toBe(false);
  });

  it("finds nothing in an inline box, which has no client box", () => {
    const inline = { ...box, clientLeft: 0, clientTop: 0, clientWidth: 0, clientHeight: 0 };
    expect(onScrollbar(inline, 100, 50)).toBe(false);
    expect(onScrollbar(inline, 205, 115)).toBe(false);
  });

  it("finds nothing in a box without scrollbars", () => {
    const plain = { ...box, clientWidth: 198, clientHeight: 98 };
    expect(onScrollbar(plain, 205, 50)).toBe(false);
    expect(onScrollbar(plain, 100, 117)).toBe(false);
  });
});
