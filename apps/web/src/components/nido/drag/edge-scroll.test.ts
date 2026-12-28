import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { edgeSpeed, useEdgeScroll } from "./edge-scroll";

describe("edgeSpeed", () => {
  // The list spans y = 100 to 500 with 36px rows.
  const at = (y: number) => edgeSpeed(y, 100, 500, 36);

  it("scrolls faster toward the top or bottom as the pointer approaches that edge", () => {
    expect(at(130)).toBeLessThan(0);
    expect(at(102)).toBeLessThan(at(130));
    expect(at(470)).toBeGreaterThan(0);
    expect(at(498)).toBeGreaterThan(at(470));
  });

  it("scrolls only within one row of an edge inside the list", () => {
    expect([136, 300, 464, 99, 501].map(at)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("useEdgeScroll", () => {
  afterEach(() => vi.restoreAllMocks());

  it("scrolls up near the top even when the first frame predates the drag", () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => frames.push(frame));
    vi.spyOn(performance, "now").mockReturnValue(1000);
    // Start at the bottom so a downward step can’t scroll any farther.
    const end = 600;
    let top = end;
    const list = document.createElement("div");
    list.getBoundingClientRect = () => new DOMRect(0, 0, 200, 400);
    Object.defineProperty(list, "scrollTop", {
      get: () => top,
      set: (value: number) => (top = Math.min(end, Math.max(0, value))),
    });
    const { result } = renderHook(() => useEdgeScroll(() => {}));
    result.current.at(list, 6, 36);
    frames.shift()!(990);
    expect(top).toBeLessThan(end);
    frames.shift()!(1006);
    expect(top).toBeLessThan(end - 5);
  });
});
