import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement, type KeyboardEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLLOW_MS, useTabScroll } from "../nido/use-tab-scroll";
import { WorkspaceContext, type WorkspaceContextValue } from "../nido/workspace-context";
import { rememberSent } from "./sent-messages";
import { useBottomStaysPut } from "./use-bottom-stays-put";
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

/**
 * A view 500px high with a 100px footer over it, on a chat with 1000px of earlier messages. Rows
 * have real positions, and the free space adds to the scroll height as in a browser.
 */
function showRows({
  earlier = 1000,
  top = Infinity,
  ...options
}: {
  earlier?: number;
  top?: number;
  toTop?: boolean;
  follows?: boolean;
  working?: boolean;
  returning?: boolean;
  first?: string;
} = {}) {
  let view = 500;
  let footer = 100;
  let scrollTop = 0;
  const heights = new Map<Element, number>();
  const scroller = document.createElement("div");
  const column = document.createElement("div");
  const space = document.createElement("div");
  space.dataset.footerSpace = "";
  scroller.append(column, space);
  document.body.append(scroller);
  const margin = () => parseFloat(space.style.marginTop) || 0;
  const startOf = (row: Element) => {
    const rows = [...column.children];
    return rows.slice(0, rows.indexOf(row)).reduce((sum, each) => sum + heights.get(each)!, 0);
  };
  const columnHeight = () =>
    [...column.children].reduce((sum, each) => sum + heights.get(each)!, 0);
  const scrollHeight = () => Math.max(view, columnHeight() + margin() + footer);
  const clamp = (next: number) => Math.max(0, Math.min(next, scrollHeight() - view));
  const box = (element: Element, start: () => number, height: () => number) =>
    (element.getBoundingClientRect = () => new DOMRect(0, start() - scrollTop, 300, height()));
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 300, view);
  box(column, () => 0, columnHeight);
  box(
    space,
    () => columnHeight() + margin(),
    () => footer,
  );
  Object.defineProperty(space, "offsetHeight", { get: () => footer });
  Object.defineProperty(scroller, "scrollHeight", { get: scrollHeight });
  Object.defineProperty(scroller, "clientHeight", { get: () => view });
  Object.defineProperty(scroller, "scrollTop", {
    get: () => (scrollTop = clamp(scrollTop)),
    set: (next: number) => (scrollTop = clamp(next)),
  });
  /** As in a browser, one layout runs every observer, then the scroll event follows. */
  const layOut = () =>
    act(() => {
      const before = scrollTop;
      scrollTop = clamp(scrollTop);
      resized.forEach((callback) => callback());
      if (scrollTop !== before) scroller.dispatchEvent(new Event("scroll"));
    });
  const add = (height: number, attribute?: [name: string, value: string]) => {
    const row = document.createElement("p");
    if (attribute) row.setAttribute(...attribute);
    heights.set(row, height);
    box(
      row,
      () => startOf(row),
      () => heights.get(row)!,
    );
    column.append(row);
    return row;
  };
  add(earlier);
  scroller.scrollTop = top;
  const scrollRef = { current: scroller };
  const hook = renderHook(
    (props) => {
      useBottomStaysPut(scrollRef);
      return useFollowReply(scrollRef, { ready: true, returning: false, ...props });
    },
    { initialProps: options },
  );
  return {
    scroller,
    space,
    hook,
    freeSpace: margin,
    layOut,
    add,
    /** Adds the row of the message that started `turnId`. */
    addMessage: (turnId: string, height = 50) => {
      const row = add(height, ["data-row-id", `${turnId}:0`]);
      layOut();
      return row;
    },
    setHeight: (row: Element, height: number) => void heights.set(row, height),
    resizeRow: (row: Element, height: number) => {
      heights.set(row, height);
      layOut();
    },
    setView: (next: { view?: number; footer?: number }) => {
      view = next.view ?? view;
      footer = next.footer ?? footer;
      layOut();
    },
    send: (key: string, turnId?: string) => {
      if (turnId !== undefined) rememberSent({ key, turnId, queued: false });
      act(() => hook.result.current.showSent(key));
    },
    settle: () => act(() => vi.advanceTimersByTime(300)),
    scrollTo: (next: number) =>
      act(() => {
        scroller.scrollTop = next;
        scroller.dispatchEvent(new Event("scroll"));
      }),
    /** How far `row` is below the top edge. */
    below: (row: Element) => row.getBoundingClientRect().top,
  };
}

describe("a message sent from this window", () => {
  afterEach(() => document.body.replaceChildren());

  it("glides to just below the top, and without following stays there as its reply outgrows the view", () => {
    const { hook, freeSpace, add, addMessage, resizeRow, send, settle, below } = showRows({
      follows: false,
    });
    send("key-one", "turn-one");
    const message = addMessage("turn-one");
    act(() => vi.advanceTimersByTime(50));
    expect(below(message)).toBeGreaterThan(24);
    settle();
    expect(below(message)).toBe(24);

    const reply = add(0);
    let space = freeSpace();
    for (const height of [20, 100, 320]) {
      resizeRow(reply, height);
      expect(below(message)).toBe(24);
      expect(freeSpace()).toBeLessThan(space);
      space = freeSpace();
      expect(hook.result.current.away).toBe(false);
    }
    resizeRow(reply, 900);
    expect(below(message)).toBe(24);
    expect(freeSpace()).toBe(0);
    expect(hook.result.current.away).toBe(true);
    // Folding the steps of a finished reply brings the space back instead of moving the view.
    resizeRow(reply, 60);
    expect(below(message)).toBe(24);
    expect(hook.result.current.away).toBe(false);
  });

  it("stays there when a folding reply fires the scroll event before the resize", () => {
    const { scroller, add, addMessage, resizeRow, setHeight, send, settle, below } = showRows({
      follows: false,
    });
    send("key-fold", "turn-fold");
    const message = addMessage("turn-fold");
    settle();
    const reply = add(900);
    resizeRow(reply, 900);
    setHeight(reply, 60);
    act(() => void scroller.dispatchEvent(new Event("scroll")));
    resizeRow(reply, 60);
    expect(below(message)).toBe(24);
  });

  it("moves at once with reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { addMessage, send, below } = showRows();
    send("key-reduced", "turn-reduced");
    expect(below(addMessage("turn-reduced"))).toBe(24);
  });

  it("follows the reply again after Latest message or a scroll to the end", () => {
    const { scroller, hook, add, addMessage, resizeRow, send, settle, scrollTo } = showRows();
    send("key-end", "turn-end");
    addMessage("turn-end");
    settle();
    const reply = add(900);
    resizeRow(reply, 900);
    const atEnd = () => scroller.scrollTop === scroller.scrollHeight - scroller.clientHeight;
    act(() => hook.result.current.jump());
    resizeRow(reply, 1000);
    expect(atEnd()).toBe(true);
    scrollTo(1200);
    resizeRow(reply, 1100);
    expect(scroller.scrollTop).toBe(1200);
    scrollTo(scroller.scrollHeight);
    resizeRow(reply, 1200);
    expect(atEnd()).toBe(true);
  });

  it("holds still after a tap and after scrolling back down to the message", () => {
    const { scroller, add, addMessage, resizeRow, send, settle, scrollTo, below } = showRows();
    send("key-tap", "turn-tap");
    const message = addMessage("turn-tap");
    settle();
    const touch = (type: string) =>
      act(() => void scroller.dispatchEvent(Object.assign(new Event(type), { touches: [] })));
    touch("touchstart");
    touch("touchend");
    settle();
    scrollTo(700);
    scrollTo(scroller.scrollHeight);
    resizeRow(add(200), 200);
    expect(below(message)).toBe(24);
  });

  it("leaves the reader where they scroll while the reply grows", () => {
    const { scroller, add, addMessage, resizeRow, send, settle, scrollTo } = showRows();
    send("key-up", "turn-up");
    addMessage("turn-up");
    settle();
    const reply = add(100);
    resizeRow(reply, 100);
    scrollTo(500);
    resizeRow(reply, 900);
    expect(scroller.scrollTop).toBe(500);
  });

  it("stops moving when the reader scrolls on the way", () => {
    const { scroller, addMessage, send, settle } = showRows();
    send("key-stop", "turn-stop");
    addMessage("turn-stop");
    act(() => vi.advanceTimersByTime(50));
    act(() => void scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -10 })));
    const { scrollTop } = scroller;
    settle();
    expect(scroller.scrollTop).toBe(scrollTop);
  });

  it("shows the end of a message taller than the view, with room for the reply", () => {
    const { addMessage, send, settle, below } = showRows();
    send("key-tall", "turn-tall");
    const message = addMessage("turn-tall", 2000);
    settle();
    // The view shows 400px above the footer, of which 160px stay free.
    expect(below(message) + 2000).toBe(240);
  });

  it("stays still as the phone keyboard, the window and the box change height", () => {
    const { add, addMessage, resizeRow, setView, send, settle, below } = showRows();
    send("key-board", "turn-board");
    const message = addMessage("turn-board");
    settle();
    const reply = add(200);
    resizeRow(reply, 200);
    for (const size of [
      { view: 300 },
      { footer: 250 },
      { view: 700, footer: 100 },
      { view: 500 },
    ]) {
      setView(size);
      expect(below(message)).toBe(24);
    }
  });

  it("keeps the message in place when its waiting bubble becomes a row", () => {
    const { add, addMessage, layOut, send, settle, below } = showRows();
    send("key-bubble");
    const bubble = add(80, ["data-waiting-key", "key-bubble"]);
    layOut();
    settle();
    expect(below(bubble)).toBe(24);
    bubble.remove();
    layOut();
    send("key-bubble", "turn-bubble");
    const row = addMessage("turn-bubble");
    expect(below(row)).toBe(24);
    act(() => vi.advanceTimersByTime(1000));
    expect(below(row)).toBe(24);
  });

  it("shows a queued message at the end, and moves it up when its turn starts", () => {
    const { scroller, hook, add, addMessage, layOut, resizeRow, send, settle, below } = showRows({
      working: true,
    });
    const running = add(100);
    layOut();
    send("key-queued", "turn-queued");
    const bubble = add(80, ["data-waiting-key", "key-queued"]);
    layOut();
    settle();
    resizeRow(running, 900);
    expect(scroller.scrollTop).toBe(scroller.scrollHeight - scroller.clientHeight);
    bubble.remove();
    const row = addMessage("turn-queued");
    settle();
    expect(below(row)).toBe(24);
    expect(hook.result.current.away).toBe(false);
  });

  it("leaves a queued message's turn alone once the reader scrolled up", () => {
    const { scroller, add, addMessage, layOut, send, settle, scrollTo } = showRows({
      working: true,
    });
    send("key-left", "turn-left");
    const bubble = add(80, ["data-waiting-key", "key-left"]);
    layOut();
    settle();
    scrollTo(300);
    bubble.remove();
    addMessage("turn-left");
    settle();
    expect(scroller.scrollTop).toBe(300);
  });

  it("moves up each of several queued messages when its turn starts", () => {
    const { add, addMessage, layOut, resizeRow, send, settle, below } = showRows({ working: true });
    add(100);
    layOut();
    const queue = (key: string, turnId: string) => {
      send(key, turnId);
      const bubble = add(80, ["data-waiting-key", key]);
      layOut();
      settle();
      return bubble;
    };
    const bubbles = [queue("key-a", "turn-a"), queue("key-b", "turn-b")];
    bubbles[0]!.remove();
    bubbles[1]!.before(addMessage("turn-a"));
    layOut();
    const first = document.querySelector('[data-row-id="turn-a:0"]')!;
    settle();
    expect(below(first)).toBe(24);
    const reply = add(0);
    bubbles[1]!.before(reply);
    resizeRow(reply, 100);
    expect(below(first)).toBe(24);
    bubbles[1]!.remove();
    const second = addMessage("turn-b");
    settle();
    expect(below(second)).toBe(24);
  });

  it.each([true, false])(
    "keeps the first of two quickly sent messages at the top (following: %s)",
    (follows) => {
      const { hook, add, addMessage, layOut, resizeRow, send, settle, below } = showRows({
        follows,
      });
      send("key-quick", "turn-quick");
      send("key-next", "turn-next");
      const first = addMessage("turn-quick");
      hook.rerender({ follows, working: true });
      const bubble = add(80, ["data-waiting-key", "key-next"]);
      layOut();
      settle();
      expect(below(first)).toBe(24);
      const reply = add(0);
      bubble.before(reply);
      resizeRow(reply, 200);
      expect(below(first)).toBe(24);
      bubble.remove();
      const second = addMessage("turn-next");
      settle();
      expect(below(second)).toBe(24);
    },
  );

  it("keeps an earlier message moving up when sending a later one fails", () => {
    const { hook, add, addMessage, layOut, send, settle, below } = showRows({ working: true });
    send("key-kept", "turn-kept");
    const bubble = add(80, ["data-waiting-key", "key-kept"]);
    layOut();
    send("key-failed");
    act(() => hook.result.current.forgetSent("key-failed"));
    settle();
    bubble.remove();
    const row = addMessage("turn-kept");
    settle();
    expect(below(row)).toBe(24);
  });

  it.each(["tap", "scroll down", "back to the end"])(
    "without following, still moves a queued message up after this touch: %s",
    (gesture) => {
      const { scroller, add, addMessage, layOut, resizeRow, send, settle, scrollTo, below } =
        showRows({ working: true, follows: false });
      const running = add(100);
      layOut();
      send("key-touch", "turn-touch");
      const bubble = add(80, ["data-waiting-key", "key-touch"]);
      layOut();
      settle();
      resizeRow(running, 900);
      const touch = (type: string) =>
        act(() => void scroller.dispatchEvent(Object.assign(new Event(type), { touches: [] })));
      touch("touchstart");
      if (gesture === "scroll down") scrollTo(scroller.scrollTop + 100);
      if (gesture === "back to the end") {
        scrollTo(300);
        scrollTo(scroller.scrollHeight);
      }
      touch("touchend");
      settle();
      bubble.remove();
      const row = addMessage("turn-touch");
      settle();
      expect(below(row)).toBe(24);
    },
  );

  // On a phone, the tap on Send closes the keyboard. The row can come before or after that.
  const phoneSend = (
    { fromEnd, follows, height }: { fromEnd: number; follows: boolean; height: number },
    rowFirst: boolean,
  ) => {
    const chat = showRows({ follows });
    chat.setView({ view: 300, footer: 150 });
    chat.scrollTo(chat.scroller.scrollHeight - 300 - fromEnd);
    chat.send("key-phone");
    chat.send("key-phone", "turn-phone");
    const early = rowFirst ? chat.addMessage("turn-phone", height) : null;
    chat.setView({ footer: 100 });
    chat.setView({ view: 400 });
    chat.setView({ view: 500 });
    const message = early ?? chat.addMessage("turn-phone", height);
    chat.settle();
    return { ...chat, message };
  };

  describe.each([true, false])("sent on a phone (following: %s)", (follows) => {
    it.each([0, 30, 300])("moves up from %ipx above the end", (fromEnd) => {
      for (const rowFirst of [false, true]) {
        const { hook, message, below } = phoneSend({ fromEnd, follows, height: 50 }, rowFirst);
        expect(below(message)).toBe(24);
        hook.unmount();
        resized = [];
      }
    });

    it("shows all of a tall message that fits once the keyboard closes", () => {
      const { add, message, resizeRow, setView, below } = phoneSend(
        { fromEnd: 0, follows, height: 200 },
        true,
      );
      expect(below(message)).toBe(24);
      resizeRow(add(20), 20);
      // Writing the next message doesn't move it again.
      for (const size of [{ view: 300 }, { footer: 150 }, { footer: 100 }, { view: 500 }]) {
        setView(size);
        expect(below(message)).toBe(24);
      }
    });
  });

  it("without following, still moves a queued message up after the stopped reply folds", () => {
    const { scroller, add, addMessage, layOut, resizeRow, send, settle, below } = showRows({
      working: true,
      follows: false,
    });
    const steps = add(600);
    add(300);
    layOut();
    scroller.scrollTop = scroller.scrollHeight;
    send("key-fold-queued", "turn-fold-queued");
    const bubble = add(80, ["data-waiting-key", "key-fold-queued"]);
    layOut();
    settle();
    const { scrollTop } = scroller;
    resizeRow(add(0), 400);
    resizeRow(steps, 100);
    expect(scroller.scrollTop).toBeLessThan(scrollTop);
    bubble.remove();
    const row = addMessage("turn-fold-queued");
    settle();
    expect(below(row)).toBe(24);
  });

  it("closes the free space when Undo send takes the message back", () => {
    const { scroller, freeSpace, add, layOut, send, settle } = showRows();
    send("key-undo");
    const bubble = add(80, ["data-waiting-key", "key-undo"]);
    layOut();
    settle();
    const { scrollTop } = scroller;
    bubble.remove();
    layOut();
    expect(scroller.scrollTop).toBe(scrollTop);
    act(() => vi.advanceTimersByTime(1000));
    expect(freeSpace()).toBe(0);
    expect(scroller.scrollTop).toBe(600);
  });

  it("starts a new chat at its first message", () => {
    rememberSent({ key: "key-first", turnId: "turn-first", queued: false });
    const { scroller, addMessage, add, resizeRow } = showRows({
      earlier: 0,
      first: "key-first",
      follows: false,
    });
    addMessage("turn-first");
    resizeRow(add(900), 900);
    expect(scroller.scrollTop).toBe(0);
  });

  it("leaves no free space in the chat after it closes", () => {
    const { space, hook, addMessage, send, settle } = showRows();
    send("key-close", "turn-close");
    addMessage("turn-close");
    settle();
    expect(space.style.marginTop).not.toBe("");
    hook.unmount();
    expect(space.style.marginTop).toBe("");
  });

  it("keeps following in a window that didn't send the message", () => {
    const { scroller, freeSpace, addMessage, add, resizeRow } = showRows();
    addMessage("turn-elsewhere");
    resizeRow(add(900), 900);
    expect(freeSpace()).toBe(0);
    expect(scroller.scrollTop).toBe(scroller.scrollHeight - scroller.clientHeight);
  });

  it("shows the message above the box and then stays still with both settings off", () => {
    const { scroller, hook, freeSpace, add, addMessage, resizeRow, send, settle, scrollTo, below } =
      showRows({ toTop: false, follows: false, top: 200 });
    send("key-off", "turn-off");
    const message = addMessage("turn-off");
    settle();
    expect(below(message) + 50).toBe(400);
    const reply = add(900);
    resizeRow(reply, 900);
    expect(below(message) + 50).toBe(400);
    expect(freeSpace()).toBe(0);
    act(() => hook.result.current.jump());
    const { scrollTop } = scroller;
    resizeRow(reply, 1000);
    expect(scroller.scrollTop).toBe(scrollTop);
    // The server's answer can come after the reader scrolled on.
    scrollTo(300);
    send("key-off", "turn-off");
    settle();
    expect(scroller.scrollTop).toBe(300);
  });

  it("follows the reply once it reaches the message box", () => {
    const { scroller, hook, add, addMessage, resizeRow, send, settle, below } = showRows();
    send("key-fill", "turn-fill");
    const message = addMessage("turn-fill");
    settle();
    const reply = add(0);
    resizeRow(reply, 320);
    expect(below(message)).toBe(24);
    for (const height of [340, 900, 1200]) {
      resizeRow(reply, height);
      expect(scroller.scrollTop).toBe(scroller.scrollHeight - scroller.clientHeight);
      expect(hook.result.current.away).toBe(false);
    }
    expect(below(message)).toBeLessThan(0);
  });

  it("doesn't start following when the phone keyboard covers a finished reply", () => {
    const { add, addMessage, resizeRow, setView, send, settle, below } = showRows();
    send("key-cover", "turn-cover");
    const message = addMessage("turn-cover");
    settle();
    resizeRow(add(200), 200);
    setView({ view: 250 });
    setView({ view: 250, footer: 140 });
    expect(below(message)).toBe(24);
  });

  it("doesn't scroll past a step the reader opens", () => {
    const { add, addMessage, resizeRow, send, settle, below } = showRows();
    send("key-open", "turn-open");
    const message = addMessage("turn-open");
    settle();
    const step = add(200);
    resizeRow(step, 200);
    step.setAttribute("aria-expanded", "false");
    act(() => step.click());
    resizeRow(step, 900);
    expect(below(message)).toBe(24);
    act(() => vi.advanceTimersByTime(1000));
    resizeRow(add(100), 100);
    expect(below(message)).toBe(24);
  });

  it("keeps an opened step in view when the reply uses up the free space later", () => {
    const { scroller, hook, add, addMessage, resizeRow, send, settle, below } = showRows();
    send("key-read", "turn-read");
    addMessage("turn-read");
    settle();
    const step = add(20);
    resizeRow(step, 20);
    step.setAttribute("aria-expanded", "false");
    act(() => step.click());
    resizeRow(step, 200);
    act(() => vi.advanceTimersByTime(5000));
    const place = below(step);
    const reply = add(0);
    for (const height of [200, 600]) {
      resizeRow(reply, height);
      expect(below(step)).toBe(place);
    }
    act(() => hook.result.current.jump());
    resizeRow(reply, 700);
    expect(scroller.scrollTop).toBe(scroller.scrollHeight - scroller.clientHeight);
  });

  it("only follows, as before, with moving sent messages off", () => {
    const { scroller, freeSpace, add, addMessage, resizeRow, send, settle, scrollTo } = showRows({
      toTop: false,
    });
    send("key-plain", "turn-plain");
    addMessage("turn-plain");
    resizeRow(add(900), 900);
    expect(scroller.scrollTop).toBe(scroller.scrollHeight - scroller.clientHeight);
    scrollTo(300);
    send("key-plain-two", "turn-plain-two");
    addMessage("turn-plain-two");
    settle();
    expect(scroller.scrollTop).toBe(300);
    expect(freeSpace()).toBe(0);
  });

  it("follows from the next new text once the setting is on, and stops once it's off", () => {
    const { scroller, hook, add, addMessage, resizeRow, send, settle, below } = showRows({
      follows: false,
    });
    const atEnd = () => scroller.scrollTop === scroller.scrollHeight - scroller.clientHeight;
    send("key-switch", "turn-switch");
    const message = addMessage("turn-switch");
    settle();
    const reply = add(900);
    resizeRow(reply, 900);
    expect(below(message)).toBe(24);
    hook.rerender({ follows: true });
    expect(below(message)).toBe(24);
    resizeRow(reply, 1000);
    expect(atEnd()).toBe(true);
    hook.rerender({ follows: false });
    const { scrollTop } = scroller;
    resizeRow(reply, 1100);
    expect(scroller.scrollTop).toBe(scrollTop);
  });

  it("leaves a reader who scrolled up in place when the setting turns on, until they jump", () => {
    const { scroller, hook, add, resizeRow, scrollTo } = showRows({ follows: false });
    const atEnd = () => scroller.scrollTop === scroller.scrollHeight - scroller.clientHeight;
    const reply = add(900);
    resizeRow(reply, 900);
    scrollTo(300);
    hook.rerender({ follows: true });
    resizeRow(reply, 1000);
    expect(scroller.scrollTop).toBe(300);
    act(() => hook.result.current.jump());
    expect(atEnd()).toBe(true);
    resizeRow(reply, 1100);
    expect(atEnd()).toBe(true);
  });
});
