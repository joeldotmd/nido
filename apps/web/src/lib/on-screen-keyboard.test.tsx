// `@nido/ui`'s on-screen keyboard check, tested here, where the DOM test setup is.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  onScreenKeyboardHeight,
  onScreenKeyboardOpen,
  onScreenKeyboardTop,
  useOnScreenKeyboard,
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
