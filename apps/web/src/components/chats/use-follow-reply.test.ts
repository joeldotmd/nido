import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement, type KeyboardEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLLOW_MS, useTabScroll } from "../nido/use-tab-scroll";
import { WorkspaceContext, type WorkspaceContextValue } from "../nido/workspace-context";
import { useFollowReply } from "./use-follow-reply";

let resized: (() => void)[] = [];

/** A chat 1000px long in a view 400px high, at its end. */
function showChat({ returning = false, top = 600 } = {}) {
  const scroller = document.createElement("div");
  let height = 1000;
  let view = 400;
  let scrollTop = top;
  Object.defineProperty(scroller, "scrollHeight", { get: () => height });
  Object.defineProperty(scroller, "clientHeight", { get: () => view });
  Object.defineProperty(scroller, "scrollTop", {
    get: () => scrollTop,
    set: (next: number) => (scrollTop = Math.max(0, Math.min(next, height - view))),
  });
  const scrollRef = { current: scroller };
  const hook = renderHook(() => useFollowReply(scrollRef, { ready: true, returning }));
  const resize = () => act(() => resized.forEach((callback) => callback()));
  return {
    scroller,
    hook,
    grow: (by: number) => {
      height += by;
      resize();
    },
    setView: (next: number) => {
      view = next;
      resize();
    },
    scrollTo: (next: number) =>
      act(() => {
        scroller.scrollTop = next;
        scroller.dispatchEvent(new Event("scroll"));
      }),
    touch: (type: "touchstart" | "touchend" | "touchcancel") =>
      act(() => {
        scroller.dispatchEvent(Object.assign(new Event(type), { touches: [] }));
      }),
  };
}

beforeEach(() => {
  resized = [];
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useFollowReply", () => {
  it("follows a reply while the view is at its end", () => {
    const { scroller, hook, grow } = showChat();
    grow(300);
    expect(scroller.scrollTop).toBe(900);
    expect(hook.result.current.away).toBe(false);
  });

  it("stops at any scroll up and offers the way back once the end is out of view", () => {
    const { scroller, hook, grow, scrollTo } = showChat();
    scrollTo(590);
    expect(hook.result.current.away).toBe(false);
    grow(300);
    expect(scroller.scrollTop).toBe(590);
    expect(hook.result.current.away).toBe(true);
  });

  it("keeps text in place when rows above it grow", () => {
    const { scroller, hook, grow, scrollTo } = showChat();
    const text = document.createElement("p");
    scroller.append(document.createElement("div"));
    scroller.firstElementChild!.append(text);
    document.body.append(scroller);
    let top = 250;
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 100, 400);
    text.getBoundingClientRect = () => new DOMRect(0, top - scroller.scrollTop, 100, 300);
    scrollTo(100);
    top += 67;
    grow(67);
    expect(scroller.scrollTop).toBe(167);
    // The replacement row should stay put when a picture loads above it.
    const fold = document.createElement("p");
    fold.getBoundingClientRect = text.getBoundingClientRect;
    text.replaceWith(fold);
    grow(0);
    top += 40;
    grow(40);
    expect(scroller.scrollTop).toBe(207);
    hook.unmount();
    expect(scroller.style.overflowAnchor).toBe("");
    scroller.remove();
  });

  it("holds the scroll position at the old end until Latest message resumes following", () => {
    const { scroller, hook, grow, scrollTo } = showChat();
    act(() => {
      scroller.scrollTop = 590;
      scroller.scrollTop = 600;
      hook.result.current.stay();
    });
    // The browser reports that scroll later.
    scrollTo(600);
    grow(300);
    expect(scroller.scrollTop).toBe(600);
    expect(hook.result.current.away).toBe(true);
    act(() => hook.result.current.jump());
    grow(50);
    expect(scroller.scrollTop).toBe(950);
  });

  it("stays on the Find match when replies arrive just after the chat opens", () => {
    const { scroller, hook, grow } = showChat();
    const scrollRef = { current: scroller };
    const workspace = { nest: { id: "nest" }, tabFor: () => null };
    renderHook(() => useTabScroll(scrollRef, "chat", false, true), {
      wrapper: ({ children }) =>
        createElement(
          WorkspaceContext.Provider,
          { value: workspace as unknown as WorkspaceContextValue },
          children,
        ),
    });
    act(() => hook.result.current.stay());
    grow(300);
    act(() => {
      vi.advanceTimersByTime(FOLLOW_MS / 2);
      scroller.dispatchEvent(new Event("scroll"));
    });
    grow(300);
    expect(scroller.scrollTop).toBe(600);
    expect(hook.result.current.away).toBe(true);
  });

  it("jumps to the end and follows again", () => {
    const { scroller, hook, grow, scrollTo } = showChat();
    scrollTo(100);
    act(() => hook.result.current.jump());
    expect(scroller.scrollTop).toBe(600);
    expect(hook.result.current.away).toBe(false);
    grow(50);
    expect(scroller.scrollTop).toBe(650);
  });

  it("follows again once the reader scrolls back to the end", () => {
    const { scroller, grow, scrollTo } = showChat();
    scrollTo(100);
    scrollTo(600);
    grow(50);
    expect(scroller.scrollTop).toBe(650);
  });

  it("holds still under a finger and follows again after a tap", () => {
    const { scroller, grow, touch } = showChat();
    touch("touchstart");
    grow(20);
    expect(scroller.scrollTop).toBe(600);
    touch("touchend");
    // Browsers also send a click after a tap.
    scroller.click();
    act(() => vi.advanceTimersByTime(300));
    expect(scroller.scrollTop).toBe(620);
    grow(20);
    expect(scroller.scrollTop).toBe(640);
  });

  it("keeps what was tapped in place when a line arrives before the click", () => {
    const { scroller, hook, grow, touch } = showChat();
    touch("touchstart");
    touch("touchend");
    grow(28);
    expect(scroller.scrollTop).toBe(600);
    expect(hook.result.current.away).toBe(false);
    scroller.click();
    act(() => vi.advanceTimersByTime(300));
    expect(scroller.scrollTop).toBe(628);
  });

  it("follows again after two quick taps", () => {
    const { scroller, grow, touch } = showChat();
    for (let taps = 0; taps < 2; taps++) {
      touch("touchstart");
      grow(28);
      touch("touchend");
      act(() => vi.advanceTimersByTime(100));
    }
    act(() => vi.advanceTimersByTime(300));
    expect(scroller.scrollTop).toBe(656);
  });

  it("stays stopped when the reader scrolls up right after a tap", () => {
    const { scroller, hook, grow, scrollTo, touch } = showChat();
    touch("touchstart");
    touch("touchend");
    scrollTo(500);
    act(() => vi.advanceTimersByTime(300));
    grow(50);
    expect(scroller.scrollTop).toBe(500);
    expect(hook.result.current.away).toBe(true);
  });

  it("follows again after a tap, however much the reply grew under the finger", () => {
    const { scroller, hook, grow, touch } = showChat();
    touch("touchstart");
    grow(100);
    touch("touchend");
    // Scrolling before the click could change its target.
    expect(scroller.scrollTop).toBe(600);
    scroller.click();
    act(() => vi.advanceTimersByTime(300));
    expect(scroller.scrollTop).toBe(700);
    expect(hook.result.current.away).toBe(false);
    grow(50);
    expect(scroller.scrollTop).toBe(750);
  });

  it("keeps a row opened by a tap in view when the reply grew under the finger", () => {
    const { scroller, hook, grow, touch } = showChat();
    const row = document.createElement("button");
    row.setAttribute("aria-expanded", "false");
    scroller.append(row);
    touch("touchstart");
    grow(100);
    touch("touchend");
    row.click();
    grow(300);
    act(() => vi.advanceTimersByTime(300));
    expect(scroller.scrollTop).toBe(600);
    expect(hook.result.current.away).toBe(true);
  });

  it.each([
    { what: "a long hold", held: 1000, end: "touchend" as const },
    { what: "a touch the browser takes over to scroll", held: 0, end: "touchcancel" as const },
  ])("stays put after $what", ({ held, end }) => {
    const { scroller, hook, grow, touch } = showChat();
    touch("touchstart");
    grow(100);
    act(() => vi.advanceTimersByTime(held));
    touch(end);
    act(() => vi.advanceTimersByTime(300));
    expect(scroller.scrollTop).toBe(600);
    expect(hook.result.current.away).toBe(true);
  });

  it("stays stopped after a finger scrolls up", () => {
    const { scroller, hook, grow, scrollTo, touch } = showChat();
    touch("touchstart");
    scrollTo(585);
    touch("touchend");
    grow(100);
    expect(scroller.scrollTop).toBe(585);
    expect(hook.result.current.away).toBe(true);
  });

  it("leaves a row the reader opened where it is", () => {
    const { scroller, hook, grow } = showChat();
    const row = document.createElement("button");
    row.setAttribute("aria-expanded", "false");
    scroller.append(row);
    row.click();
    grow(300);
    expect(scroller.scrollTop).toBe(600);
    expect(hook.result.current.away).toBe(true);
    // Closing the row puts the chat back at the end without a scroll event.
    row.setAttribute("aria-expanded", "true");
    row.click();
    grow(-300);
    expect(hook.result.current.away).toBe(false);
    // The agent keeps writing within 200ms of both clicks.
    grow(50);
    expect(scroller.scrollTop).toBe(650);
  });

  it("keeps following after a click on nothing that opens", () => {
    const { scroller, grow } = showChat();
    scroller.append(document.createElement("p"));
    scroller.querySelector("p")?.click();
    grow(300);
    expect(scroller.scrollTop).toBe(900);
  });

  it("scrolls the chat from an empty message box, and leaves a written one alone", () => {
    const { scroller, hook } = showChat();
    const box = document.createElement("textarea");
    const readerScrolled = vi.fn();
    scroller.addEventListener("keydown", readerScrolled);
    const press = (key: string, change = {}) => {
      const event = { key, target: box, nativeEvent: {}, preventDefault: vi.fn(), ...change };
      act(() => hook.result.current.onBoxKeyDown(event as unknown as KeyboardEvent));
      return event.preventDefault.mock.calls.length > 0;
    };
    expect(press("Home")).toBe(true);
    expect(scroller.scrollTop).toBe(0);
    expect(readerScrolled).toHaveBeenCalledOnce();
    press("PageDown");
    expect(scroller.scrollTop).toBe(360);
    press("PageUp");
    expect(scroller.scrollTop).toBe(0);
    press("End");
    expect(scroller.scrollTop).toBe(600);
    expect(press("Home", { shiftKey: true })).toBe(false);
    expect(press("a")).toBe(false);
    box.value = "Draft";
    expect(press("Home")).toBe(false);
    expect(scroller.scrollTop).toBe(600);
  });

  it("stays at the end when the phone keyboard opens, and keeps away when scrolled up", () => {
    const { scroller, hook, setView, scrollTo } = showChat();
    setView(200);
    expect(scroller.scrollTop).toBe(800);
    scrollTo(300);
    setView(400);
    expect(scroller.scrollTop).toBe(300);
    expect(hook.result.current.away).toBe(true);
  });

  it("leaves a tab's restored place alone, then offers the way back", () => {
    const { scroller, hook, grow } = showChat({ returning: true });
    grow(500);
    expect(scroller.scrollTop).toBe(600);
    expect(hook.result.current.away).toBe(false);
    act(() => vi.advanceTimersByTime(FOLLOW_MS));
    expect(hook.result.current.away).toBe(true);
  });
});
