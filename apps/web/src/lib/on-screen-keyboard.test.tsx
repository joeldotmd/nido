// `@nido/ui`'s on-screen keyboard check, tested here, where the DOM test setup is.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  onScreenKeyboardFullHeight,
  onScreenKeyboardHeight,
  onScreenKeyboardOpen,
  onScreenKeyboardTop,
  useOnScreenKeyboard,
  useOnScreenKeyboardBottom,
  useOnScreenKeyboardTop,
} from "@nido/ui";

/** A visual viewport the tests resize, as a phone's does when its keyboard opens and closes. */
class FakeViewport extends EventTarget {
  height = 800;
  scale = 1;
  offsetTop = 0;
  set(change: Partial<Pick<FakeViewport, "height" | "scale" | "offsetTop">>) {
    Object.assign(this, change);
    this.dispatchEvent(new Event("resize"));
  }
}

let viewport: FakeViewport;
let field: HTMLInputElement;
const realViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
const realHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");

beforeEach(() => {
  viewport = new FakeViewport();
  Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  field = document.createElement("input");
  document.body.append(field);
  // The check remembers that the keyboard was open until the visible part is whole, as it is now.
  onScreenKeyboardOpen();
});

afterEach(() => {
  field.remove();
  for (const [name, real] of [
    ["visualViewport", realViewport],
    ["innerHeight", realHeight],
  ] as const) {
    if (real) Object.defineProperty(window, name, real);
    else Reflect.deleteProperty(window, name);
  }
});

/** The keyboard opening: the visible part loses `height` pixels at the bottom. */
const openKeyboard = (height = 320) => viewport.set({ height: 800 - height });

/** The keyboard closing: the visible part is whole again. */
const closeKeyboard = () => viewport.set({ height: 800, offsetTop: 0 });

describe("onScreenKeyboardOpen", () => {
  it("is open while a text field has focus and the visible part is a keyboard shorter", () => {
    field.focus();
    expect(onScreenKeyboardOpen()).toBe(false);
    openKeyboard();
    expect(onScreenKeyboardOpen()).toBe(true);
  });

  it("is closed when nothing that takes typing has focus", () => {
    openKeyboard();
    expect(onScreenKeyboardOpen()).toBe(false);
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    document.body.append(checkbox);
    checkbox.focus();
    expect(onScreenKeyboardOpen()).toBe(false);
    checkbox.remove();
  });

  it("counts a text area and editable content, but not a read-only field", () => {
    openKeyboard();
    field.readOnly = true;
    field.focus();
    expect(onScreenKeyboardOpen()).toBe(false);
    const area = document.createElement("textarea");
    document.body.append(area);
    area.focus();
    expect(onScreenKeyboardOpen()).toBe(true);
    area.remove();

    closeKeyboard();
    expect(onScreenKeyboardOpen()).toBe(false);
    openKeyboard();
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    document.body.append(editable);
    editable.focus();
    expect(onScreenKeyboardOpen()).toBe(true);
    editable.remove();
  });

  it("stays open while a press moves the focus onto a button, until the visible part is whole", () => {
    field.focus();
    openKeyboard();
    expect(onScreenKeyboardOpen()).toBe(true);
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    expect(onScreenKeyboardOpen()).toBe(true);
    closeKeyboard();
    expect(onScreenKeyboardOpen()).toBe(false);
    openKeyboard();
    expect(onScreenKeyboardOpen()).toBe(false);
    button.remove();
  });

  it("is closed when the browser's toolbars, not a keyboard, take the room", () => {
    field.focus();
    openKeyboard(100);
    expect(onScreenKeyboardOpen()).toBe(false);
  });

  it("is closed when the page is only zoomed in", () => {
    field.focus();
    viewport.set({ height: 400, scale: 2 });
    expect(onScreenKeyboardOpen()).toBe(false);
  });

  it("is closed in a browser without a visual viewport", () => {
    Object.defineProperty(window, "visualViewport", { value: null, configurable: true });
    field.focus();
    expect(onScreenKeyboardOpen()).toBe(false);
  });
});

describe("onScreenKeyboardTop", () => {
  it("is how far the page scrolled under the keyboard, while it's open", () => {
    field.focus();
    viewport.set({ height: 480, offsetTop: 120 });
    expect(onScreenKeyboardTop()).toBe(120);
    closeKeyboard();
    expect(onScreenKeyboardTop()).toBe(0);
  });
});

describe("onScreenKeyboardHeight", () => {
  it("is what the keyboard covers above the window's bottom, while it's open", () => {
    field.focus();
    expect(onScreenKeyboardHeight()).toBe(0);
    openKeyboard(320);
    expect(onScreenKeyboardHeight()).toBe(320);
    // Scrolled 120px down under a 200px keyboard: the visible part ends 200px above the bottom.
    viewport.set({ height: 480, offsetTop: 120 });
    expect(onScreenKeyboardHeight()).toBe(200);
    closeKeyboard();
    expect(onScreenKeyboardHeight()).toBe(0);
  });
});

describe("useOnScreenKeyboardBottom", () => {
  it("follows the top of a keyboard that covers the page", () => {
    const { result } = renderHook(() => useOnScreenKeyboardBottom());
    act(() => field.focus());
    act(() => openKeyboard(320));
    expect(result.current).toBe(480);
    act(() => viewport.set({ height: 480, offsetTop: 120 }));
    expect(result.current).toBe(600);
  });
});

describe("onScreenKeyboardFullHeight", () => {
  it("reports the full keyboard height as the page scrolls underneath", () => {
    field.focus();
    expect(onScreenKeyboardFullHeight()).toBe(0);
    openKeyboard();
    expect(onScreenKeyboardFullHeight()).toBe(320);
    viewport.set({ height: 480, offsetTop: 120 });
    expect(onScreenKeyboardHeight()).toBe(200);
    expect(onScreenKeyboardFullHeight()).toBe(320);
    closeKeyboard();
    expect(onScreenKeyboardFullHeight()).toBe(0);
  });
});

/** A browser that ends the page above the keyboard, so the visible part is as tall as the window. */
describe("when the browser resizes the page for the keyboard", () => {
  let touch: boolean;
  const page = document.documentElement;
  const resizePage = (width: number, height: number, tall = { width: 390, height: 844 }) => {
    for (const [target, name, value] of [
      [page, "clientWidth", width],
      [page, "clientHeight", height],
      [window, "innerHeight", height],
      [screen, "width", tall.width],
      [screen, "height", tall.height],
    ] as const) {
      Object.defineProperty(target, name, { value, configurable: true });
    }
    viewport.height = height;
    window.dispatchEvent(new Event("resize"));
    return onScreenKeyboardOpen();
  };
  const realScreen = { width: screen.width, height: screen.height };

  beforeEach(() => {
    touch = true;
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => Object.assign(new EventTarget(), { matches: touch, media: query }) as never,
    );
    resizePage(390, 802);
  });

  afterEach(() => {
    field.blur();
    resizePage(390, 802);
    vi.restoreAllMocks();
    Reflect.deleteProperty(page, "clientWidth");
    Reflect.deleteProperty(page, "clientHeight");
    for (const name of ["width", "height"] as const) {
      Object.defineProperty(screen, name, { value: realScreen[name], configurable: true });
    }
  });

  it("detects an open keyboard with no overlap and notices when it closes", () => {
    field.focus();
    expect(resizePage(390, 448)).toBe(true);
    expect(onScreenKeyboardHeight()).toBe(0);
    expect(resizePage(390, 802)).toBe(false);
  });

  it("reports no overlap even when the visual viewport is shorter than the resized page", () => {
    field.focus();
    resizePage(390, 448);
    viewport.set({ height: 390 });
    expect(onScreenKeyboardOpen()).toBe(true);
    expect(onScreenKeyboardHeight()).toBe(0);
  });

  it("reports the full keyboard height when the browser shrinks the viewport", () => {
    field.focus();
    resizePage(390, 448);
    expect(onScreenKeyboardFullHeight()).toBe(354);
    viewport.set({ height: 390 });
    expect(onScreenKeyboardFullHeight()).toBe(354);
    resizePage(390, 802);
    expect(onScreenKeyboardFullHeight()).toBe(0);
  });

  it("still detects the keyboard after the field loses focus", () => {
    field.focus();
    resizePage(390, 448);
    field.blur();
    expect(onScreenKeyboardOpen()).toBe(true);
    expect(resizePage(390, 802)).toBe(false);
  });

  it("ignores a small change in height caused by a toolbar", () => {
    field.focus();
    expect(resizePage(390, 702)).toBe(false);
  });

  it("ignores window resizing on a device without a touch screen", () => {
    touch = false;
    field.focus();
    expect(resizePage(390, 448)).toBe(false);
  });

  it("ignores a height change that happened before the field gained focus", () => {
    resizePage(390, 448);
    field.focus();
    expect(onScreenKeyboardOpen()).toBe(false);
  });

  it.each([
    ["swaps the reported screen width and height", { width: 844, height: 390 }],
    ["keeps the original screen dimensions", { width: 390, height: 844 }],
  ])("detects the keyboard after rotation when the browser %s", (_, turned) => {
    field.focus();
    resizePage(390, 448);
    expect(resizePage(844, 150, turned)).toBe(true);
    expect(resizePage(844, 348, turned)).toBe(false);
    expect(resizePage(390, 802)).toBe(false);
  });

  it("stops detecting a keyboard when the page stays short after the field loses focus", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const { result } = renderHook(() => useOnScreenKeyboard());
      act(() => field.focus());
      act(() => void resizePage(390, 448));
      expect(result.current).toBe(true);
      act(() => field.blur());
      act(() => void vi.advanceTimersByTime(900));
      expect(result.current).toBe(true);
      act(() => void vi.advanceTimersByTime(200));
      expect(result.current).toBe(false);
      // The shorter window is now the full height, so a real keyboard still counts.
      act(() => field.focus());
      expect(result.current).toBe(false);
      act(() => void resizePage(390, 200));
      expect(result.current).toBe(true);
      act(() => void resizePage(390, 448));
      expect(result.current).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("places menus at the end of the resized page, whatever the visual viewport reports", () => {
    const { result } = renderHook(() => useOnScreenKeyboardBottom());
    expect(result.current).toBe(802);
    act(() => field.focus());
    act(() => void resizePage(390, 448));
    act(() => viewport.set({ height: 390 }));
    expect(result.current).toBe(448);
    act(() => void resizePage(390, 420));
    expect(result.current).toBe(420);
  });

  it("updates the component when the keyboard opens and closes", () => {
    const { result } = renderHook(() => useOnScreenKeyboard());
    act(() => field.focus());
    act(() => void resizePage(390, 448));
    expect(result.current).toBe(true);
    act(() => void resizePage(390, 802));
    expect(result.current).toBe(false);
  });
});

describe("useOnScreenKeyboard", () => {
  it("follows the keyboard as it opens and closes, and the focus into a field", () => {
    const { result } = renderHook(() => [useOnScreenKeyboard(), useOnScreenKeyboardTop()]);
    expect(result.current).toEqual([false, 0]);
    act(() => viewport.set({ height: 480, offsetTop: 40 }));
    expect(result.current).toEqual([false, 0]);
    act(() => field.focus());
    expect(result.current).toEqual([true, 40]);
    act(() => field.blur());
    expect(result.current).toEqual([true, 40]);
    act(() => closeKeyboard());
    expect(result.current).toEqual([false, 0]);
  });
});
