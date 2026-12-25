import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBottomStaysPut } from "./use-bottom-stays-put";

/** The observers made, called by `resize` as the browser would after a layout. */
let observers: { callback: ResizeObserverCallback; targets: Element[] }[] = [];

class StandInResizeObserver {
  #entry: (typeof observers)[number];
  constructor(callback: ResizeObserverCallback) {
    this.#entry = { callback, targets: [] };
    observers.push(this.#entry);
  }
  observe(target: Element) {
    this.#entry.targets.push(target);
  }
  unobserve() {}
  disconnect() {
    observers = observers.filter((entry) => entry !== this.#entry);
  }
}

/** A conversation 1000px long in a scroller `height` high, with the box showing when `boxShows`. */
function showConversation(height: number, boxShows = true) {
  const scroller = document.createElement("div");
  let clientHeight = height;
  Object.defineProperty(scroller, "clientHeight", { get: () => clientHeight });
  document.body.append(scroller);
  const scrollRef = { current: scroller };
  const hook = renderHook((shows: boolean) => useBottomStaysPut(scrollRef, shows), {
    initialProps: boxShows,
  });
  const resize = (next: number) => {
    clientHeight = next;
    for (const { callback, targets } of observers)
      if (targets.includes(scroller)) callback([], new StandInResizeObserver(() => {}));
  };
  const scrollTo = (top: number) => {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event("scroll"));
  };
  return { scroller, resize, scrollTo, ...hook };
}

beforeEach(() => {
  observers = [];
  vi.stubGlobal("ResizeObserver", StandInResizeObserver);
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("useBottomStaysPut", () => {
  it("keeps the newest message in sight when the keyboard opens under the box", () => {
    const { scroller, resize, scrollTo } = showConversation(600);
    scrollTo(400);
    resize(300);
    expect(scroller.scrollTop).toBe(700);
  });

  it("keeps the same message at the bottom when the conversation gets taller again", () => {
    const { scroller, resize, scrollTo } = showConversation(300);
    scrollTo(700);
    resize(600);
    expect(scroller.scrollTop).toBe(400);
  });

  it("leaves the newest message in sight when the keyboard closes and the browser moved it already", () => {
    const { scroller, resize, scrollTo } = showConversation(300);
    scrollTo(700);
    // The browser keeps the scroller within its new end before observers run.
    scroller.scrollTop = 400;
    resize(600);
    expect(scroller.scrollTop).toBe(400);
  });

  it("keeps a chat scrolled up on the same message at its bottom", () => {
    const { scroller, resize, scrollTo } = showConversation(600);
    scrollTo(100);
    resize(450);
    expect(scroller.scrollTop).toBe(250);
  });

  it("leaves a hidden tab where it was when it shows again", () => {
    const { scroller, resize, scrollTo } = showConversation(600);
    scrollTo(200);
    resize(0);
    resize(600);
    expect(scroller.scrollTop).toBe(200);
  });

  it("leaves a chat at its top when the box shows up as it loads", () => {
    const { scroller, resize, scrollTo, rerender } = showConversation(700, false);
    scrollTo(0);
    resize(600);
    rerender(true);
    resize(600);
    expect(scroller.scrollTop).toBe(0);
    resize(300);
    expect(scroller.scrollTop).toBe(300);
  });

  it("leaves a place put back just now alone when the height is unchanged", () => {
    const { scroller, resize, scrollTo } = showConversation(600);
    scrollTo(100);
    scroller.scrollTop = 500;
    resize(600);
    expect(scroller.scrollTop).toBe(500);
  });

  it("stops when the chat closes", () => {
    const { scroller, resize, scrollTo, unmount } = showConversation(600);
    scrollTo(200);
    unmount();
    resize(300);
    expect(scroller.scrollTop).toBe(200);
  });
});
