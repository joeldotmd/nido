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

/** A conversation 1000px long in a scroller `height` high. */
function showConversation(height: number, initiallyReady = true, initialSpace = 0) {
  const scroller = document.createElement("div");
  let clientHeight = height;
  Object.defineProperty(scroller, "clientHeight", { get: () => clientHeight });
  const space = document.createElement("div");
  space.dataset.footerSpace = "";
  let spaceHeight = initialSpace;
  Object.defineProperty(space, "offsetHeight", { get: () => spaceHeight });
  scroller.append(space);
  document.body.append(scroller);
  const scrollRef = { current: scroller };
  const hook = renderHook(({ ready }) => useBottomStaysPut(scrollRef, ready), {
    initialProps: { ready: initiallyReady },
  });
  const notify = (target: Element) => {
    for (const { callback, targets } of observers)
      if (targets.includes(target)) callback([], new StandInResizeObserver(() => {}));
  };
  const resize = (next: number) => {
    clientHeight = next;
    notify(scroller);
  };
  const resizeSpace = (next: number) => {
    spaceHeight = next;
    notify(space);
    // jsdom doesn't scroll, so report the new position as a browser would.
    scroller.dispatchEvent(new Event("scroll"));
  };
  const scrollTo = (top: number) => {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event("scroll"));
  };
  return { scroller, resize, resizeSpace, scrollTo, ...hook };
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

  it("keeps the same line above the message box as it grows and shrinks", () => {
    const { scroller, resizeSpace, scrollTo } = showConversation(600, true, 60);
    scrollTo(400);
    resizeSpace(160);
    expect(scroller.scrollTop).toBe(500);
    resizeSpace(60);
    expect(scroller.scrollTop).toBe(400);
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

  it("keeps the chat at the bottom when the message box grows during the scroll", () => {
    const { scroller, resizeSpace } = showConversation(600, true, 60);
    // The box grows before the browser fires the scroll event.
    scroller.scrollTop = 400;
    resizeSpace(160);
    expect(scroller.scrollTop).toBe(500);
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

  it("leaves a place put back just now alone when the height is unchanged", () => {
    const { scroller, resize, scrollTo } = showConversation(600);
    scrollTo(100);
    scroller.scrollTop = 500;
    resize(600);
    expect(scroller.scrollTop).toBe(500);
  });

  it("leaves a tab's place alone as the box shows up", () => {
    const { scroller, resize, scrollTo, rerender } = showConversation(600, false);
    scrollTo(200);
    resize(534);
    rerender({ ready: true });
    expect(scroller.scrollTop).toBe(200);
    resize(300);
    expect(scroller.scrollTop).toBe(434);
  });

  it("stops when the chat closes", () => {
    const { scroller, resize, scrollTo, unmount } = showConversation(600);
    scrollTo(200);
    unmount();
    resize(300);
    expect(scroller.scrollTop).toBe(200);
  });
});
