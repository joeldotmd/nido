import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bringPairIntoView,
  clearRoom,
  type PairView,
  landClear,
  roomWith,
  scrollerOf,
  TOAST_GAP,
  whenStill,
} from "./pair-scroll";
import { addRoomAtEnd } from "./typed-menu-place";

/** The Page's view: 0 to 800 on the screen, scrolled to `top` of `max`. */
const area = { top: 0, bottom: 800 };
const scroll = (top: number, max = 5000) => ({ top, max });

describe("where a pair lands, with the toasts at the bottom", () => {
  it("doesn't move when it's already clear of the toasts", () => {
    expect(
      landClear({ top: 100, bottom: 200 }, area, [{ top: 650, bottom: 780 }], "bottom", scroll(0)),
    ).toEqual({ by: 0, roomBefore: 0, roomAfter: 0 });
  });

  it("rises above them", () => {
    const pair = { top: 600, bottom: 670 };
    const toast = { top: 649, bottom: 784 };
    const { by } = landClear(pair, area, [toast], "bottom", scroll(1000));
    expect(pair.bottom - by).toBe(toast.top - TOAST_GAP);
  });

  it("rises above the whole stack, spread out past the window's middle", () => {
    const pair = { top: 500, bottom: 600 };
    const stack = [
      { top: 355, bottom: 490 },
      { top: 502, bottom: 637 },
      { top: 649, bottom: 784 },
    ];
    const { by } = landClear(pair, area, stack, "bottom", scroll(1000));
    expect(pair.bottom - by).toBe(355 - TOAST_GAP);
  });

  it("asks for room at the end when the Page can't scroll that far", () => {
    const pair = { top: 651, bottom: 719 };
    const toast = { top: 649, bottom: 784 };
    const result = landClear(pair, area, [toast], "bottom", scroll(990, 1000));
    expect(result.by).toBe(719 - (649 - TOAST_GAP));
    expect(result.roomAfter).toBe(990 + result.by - 1000);
    expect(result.roomBefore).toBe(0);
  });

  it("asks for just the room it needs where the content ends short of the area", () => {
    // The content ends 55 px short of the area, so scrolling 40 px needs 95 px of room.
    const pair = { top: 600, bottom: 673 };
    const toast = { top: 649, bottom: 784 };
    const result = landClear(pair, area, [toast], "bottom", scroll(0, -55));
    expect(result.by).toBe(673 - (649 - TOAST_GAP));
    expect(result.roomAfter).toBe(result.by + 55);
  });

  it("asks for no room where the content ends short of the area and it needn't move", () => {
    const result = landClear(
      { top: 100, bottom: 200 },
      area,
      [{ top: 649, bottom: 784 }],
      "bottom",
      scroll(0, -55),
    );
    expect(result).toEqual({ by: 0, roomBefore: 0, roomAfter: 0 });
  });

  it("keeps its top in view when it's taller than the room above the toasts", () => {
    const pair = { top: 300, bottom: 1300 };
    const { by } = landClear(pair, area, [{ top: 649, bottom: 784 }], "bottom", scroll(1000));
    expect(pair.top - by).toBe(area.top + TOAST_GAP);
  });
});

describe("where a pair lands, with the toasts at the top", () => {
  const toast = { top: 16, bottom: 151 };

  it("comes up from below the window to just below the toasts", () => {
    const pair = { top: 750, bottom: 818 };
    const { by } = landClear(pair, area, [toast], "top", scroll(1000));
    expect(pair.top - by).toBe(toast.bottom + TOAST_GAP);
  });

  it("goes down below them when it's under them", () => {
    const pair = { top: 133, bottom: 200 };
    const { by } = landClear(pair, area, [toast], "top", scroll(1000));
    expect(pair.top - by).toBe(toast.bottom + TOAST_GAP);
  });

  it("asks for room at the start when the pair is first on the Page", () => {
    const pair = { top: 133, bottom: 200 };
    const result = landClear(pair, area, [toast], "top", scroll(0));
    expect(result.by).toBe(133 - (151 + TOAST_GAP));
    expect(result.roomBefore).toBe(-result.by);
  });
});

describe("room for a pair", () => {
  it("adds to the room already there, which the Page's height counted", () => {
    expect(roomWith("88px", 40)).toBe("128px");
    expect(roomWith("", 40)).toBe("40px");
    expect(roomWith("88px", 0)).toBe("88px");
  });
});

describe("waiting for the toasts to stop moving", () => {
  let frames: FrameRequestCallback[] = [];
  afterEach(() => vi.unstubAllGlobals());
  const runFrame = () => {
    const now = frames;
    frames = [];
    for (const frame of now) frame(0);
  };

  it("goes on once the boxes are the same two frames in a row", () => {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    const tops = [900, 800, 700, 649, 649, 649];
    let read = 0;
    let done = false;
    whenStill(
      () => [{ top: tops[Math.min(read++, tops.length - 1)]!, bottom: 784 }],
      () => {
        done = true;
      },
    );
    for (let frame = 0; frame < 4 && !done; frame++) runFrame();
    expect(done).toBe(false);
    for (let frame = 0; frame < 3 && !done; frame++) runFrame();
    expect(done).toBe(true);
  });

  it("goes on anyway after enough frames", () => {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    let top = 0;
    let done = false;
    whenStill(
      () => [{ top: top++, bottom: 784 }],
      () => {
        done = true;
      },
    );
    for (let frame = 0; frame < 100 && !done; frame++) runFrame();
    expect(done).toBe(true);
  });
});

describe("the Page's scroll area", () => {
  /** An element set to scroll, `height` tall, holding content `content` tall. */
  function box(height: number, content: number) {
    const element = document.createElement("div");
    element.style.overflowY = "auto";
    const inner = document.createElement("div");
    element.append(inner);
    Object.defineProperty(element, "clientHeight", { value: height });
    Object.defineProperty(element, "scrollHeight", { value: Math.max(height, content) });
    element.getBoundingClientRect = () => new DOMRect(0, 0, 100, height);
    inner.getBoundingClientRect = () => new DOMRect(0, 0, 100, content);
    return { element, inner };
  }

  it("is the element set to scroll, even while its content fits, when its height isn't its content's", () => {
    const area = box(800, 300);
    document.body.append(area.element);
    expect(scrollerOf(area.inner)).toBe(area.element);
    area.element.remove();
  });

  it("is the outermost element set to scroll when everything fits each exactly", () => {
    const area = box(691, 691);
    const wrapper = box(691, 691);
    area.inner.append(wrapper.element);
    document.body.append(area.element);
    expect(scrollerOf(wrapper.inner)).toBe(area.element);
    area.element.remove();
  });

  it("isn't a wrapper that only grows with its content, though it's set to scroll", () => {
    const area = box(800, 300);
    const wrapper = box(300, 300);
    area.inner.append(wrapper.element);
    document.body.append(area.element);
    expect(scrollerOf(wrapper.inner)).toBe(area.element);
    area.element.remove();
  });
});

describe("bringing a pair into view", () => {
  let frames: FrameRequestCallback[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.replaceChildren();
  });
  const runFrames = (count: number) => {
    for (let frame = 0; frame < count; frame++) {
      const now = frames;
      frames = [];
      for (const run of now) run(0);
    }
  };

  it("still watches the pair when a scroll moves nothing, and lands it again once it moves", () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    // A scroll area that won't move, a toast at the bottom, and the pair's block under it.
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    Object.defineProperty(scroller, "clientHeight", { value: 800 });
    Object.defineProperty(scroller, "scrollHeight", { value: 2000 });
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 100, 800);
    const scrollBy = vi.fn();
    scroller.scrollBy = scrollBy;
    const toast = document.createElement("div");
    toast.dataset.slot = "toast";
    toast.getBoundingClientRect = () => new DOMRect(0, 649, 100, 135);
    const dom = document.createElement("div");
    const block = document.createElement("p");
    let blockTop = 600;
    block.getBoundingClientRect = () => new DOMRect(0, blockTop, 100, 70);
    dom.append(block);
    scroller.append(dom);
    document.body.append(scroller, toast);
    const view: PairView = { dom, isDestroyed: false, nodeDOM: () => block };

    bringPairIntoView(view, () => [0]);
    runFrames(30);
    expect(scrollBy).toHaveBeenCalledTimes(1);

    // A save's answer draws blocks above it again and moves it back under the toast.
    blockTop = 700;
    vi.advanceTimersByTime(150);
    runFrames(30);
    expect(scrollBy).toHaveBeenCalledTimes(2);
  });

  it("scrolls again once the room it added is laid out, when the first scroll came too soon", () => {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    // A Page too short to scroll: 700px of content in 800. Room added at its end is laid out a
    // moment later, as with reduced motion's short transitions, so the first, instant scroll moves
    // nothing.
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    const dom = document.createElement("div");
    let laidOut = 0;
    const content = () => 700 + laidOut;
    Object.defineProperty(scroller, "clientHeight", { value: 800 });
    Object.defineProperty(scroller, "scrollHeight", { get: () => Math.max(800, content()) });
    let top = 0;
    Object.defineProperty(scroller, "scrollTop", { get: () => top });
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 100, 800);
    dom.getBoundingClientRect = () => new DOMRect(0, -top, 100, content());
    const scrollBy = vi.fn(({ top: by = 0 }: ScrollToOptions) => {
      top = Math.max(0, Math.min(top + by, content() - 800));
      laidOut = Number.parseFloat(dom.style.paddingBottom) || 0;
    });
    Object.defineProperty(scroller, "scrollBy", { value: scrollBy });
    const toast = document.createElement("div");
    toast.dataset.slot = "toast";
    toast.getBoundingClientRect = () => new DOMRect(0, 649, 100, 135);
    const block = document.createElement("p");
    block.getBoundingClientRect = () => new DOMRect(0, 600 - top, 100, 70);
    dom.append(block);
    scroller.append(dom);
    document.body.append(scroller, toast);
    const view: PairView = { dom, isDestroyed: false, nodeDOM: () => block };

    bringPairIntoView(view, () => [0]);
    runFrames(60);
    expect(scrollBy.mock.calls.length).toBeGreaterThan(1);
    expect(top).toBeGreaterThan(0);
    // Its band's bottom is clear of the toast.
    expect(block.getBoundingClientRect().bottom + 6).toBeLessThanOrEqual(649 - TOAST_GAP);
  });

  it("tries once more after adding room, not on every try, where the area grows with it", () => {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    // The only element set to scroll grows with its content, so it never scrolls.
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    const dom = document.createElement("div");
    const content = () => 700 + (Number.parseFloat(dom.style.paddingBottom) || 0);
    Object.defineProperty(scroller, "clientHeight", { get: content });
    Object.defineProperty(scroller, "scrollHeight", { get: content });
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 100, content());
    dom.getBoundingClientRect = () => new DOMRect(0, 0, 100, content());
    const scrollBy = vi.fn();
    Object.defineProperty(scroller, "scrollBy", { value: scrollBy });
    const toast = document.createElement("div");
    toast.dataset.slot = "toast";
    toast.getBoundingClientRect = () => new DOMRect(0, 649, 100, 135);
    const block = document.createElement("p");
    block.getBoundingClientRect = () => new DOMRect(0, 600, 100, 70);
    dom.append(block);
    scroller.append(dom);
    document.body.append(scroller, toast);
    const view: PairView = { dom, isDestroyed: false, nodeDOM: () => block };

    bringPairIntoView(view, () => [0]);
    runFrames(200);
    expect(scrollBy).toHaveBeenCalledTimes(2);
  });

  describe("when the phone toolbar and a pair both need space", () => {
    const TOOLBAR = 44;
    /** Set up a page that exactly fills the viewport, with a pair that needs to scroll above its toast. */
    const landPair = () => {
      vi.stubGlobal("matchMedia", () => ({ matches: true }));
      const scroller = document.createElement("div");
      scroller.style.overflowY = "auto";
      const dom = document.createElement("div");
      const content = () => 800 + (Number.parseFloat(dom.style.paddingBottom) || 0);
      Object.defineProperty(scroller, "clientHeight", { value: 800 });
      Object.defineProperty(scroller, "scrollHeight", { get: content });
      let top = 0;
      Object.defineProperty(scroller, "scrollTop", { get: () => top });
      scroller.getBoundingClientRect = () => new DOMRect(0, 0, 100, 800);
      dom.getBoundingClientRect = () => new DOMRect(0, -top, 100, content());
      Object.defineProperty(scroller, "scrollBy", {
        value: ({ top: by = 0 }: ScrollToOptions) => {
          top = Math.max(0, Math.min(top + by, content() - 800));
        },
      });
      const toast = document.createElement("div");
      toast.dataset.slot = "toast";
      toast.getBoundingClientRect = () => new DOMRect(0, 649, 100, 135);
      const block = document.createElement("p");
      block.getBoundingClientRect = () => new DOMRect(0, 670 - top, 100, 70);
      dom.append(block);
      scroller.append(dom);
      document.body.append(scroller, toast);
      const view: PairView = { dom, isDestroyed: false, nodeDOM: () => block };
      const land = () => {
        bringPairIntoView(view, () => [0]);
        runFrames(60);
      };
      return { view, land, padding: () => Number.parseFloat(dom.style.paddingBottom) || 0 };
    };

    it("keeps the toolbar's padding when the pair is resolved", () => {
      vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
      const { view, land, padding } = landPair();
      const removeToolbar = addRoomAtEnd(view.dom, TOOLBAR);
      land();
      expect(padding()).toBeGreaterThan(TOOLBAR);
      clearRoom(view);
      expect(padding()).toBe(TOOLBAR);
      removeToolbar();
      expect(padding()).toBe(0);
    });

    it("leaves no extra padding when the toolbar opens during a conflict and closes after it's resolved", () => {
      vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
      const { view, land, padding } = landPair();
      land();
      const pairs = padding();
      expect(pairs).toBeGreaterThan(0);
      const removeToolbar = addRoomAtEnd(view.dom, TOOLBAR);
      expect(padding()).toBe(pairs + TOOLBAR);
      clearRoom(view);
      removeToolbar();
      expect(padding()).toBe(0);
    });

    it("keeps the pair's padding when the toolbar closes first", () => {
      vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
      const { view, land, padding } = landPair();
      const removeToolbar = addRoomAtEnd(view.dom, TOOLBAR);
      land();
      const both = padding();
      expect(both).toBeGreaterThan(TOOLBAR);
      removeToolbar();
      expect(padding()).toBe(both - TOOLBAR);
      clearRoom(view);
      expect(padding()).toBe(0);
    });
  });
});
