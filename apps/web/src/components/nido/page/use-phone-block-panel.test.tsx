import { act, renderHook } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageExtensions } from "./page-schema";
import { usePhoneBlockPanel } from "./use-phone-block-panel";

/** The keyboard as the browser reports it: over the page, or by making the page shorter. */
const keyboard = vi.hoisted(() => ({
  covered: 0,
  full: 0,
  listeners: new Set<() => void>(),
}));
vi.mock("@nido/ui", async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (change: () => void) => {
    keyboard.listeners.add(change);
    return () => keyboard.listeners.delete(change);
  };
  return {
    ...(await original<object>()),
    onScreenKeyboardFullHeight: () => keyboard.full,
    useOnScreenKeyboardFullHeight: () => useSyncExternalStore(subscribe, () => keyboard.full),
    useOnScreenKeyboardHeight: () => useSyncExternalStore(subscribe, () => keyboard.covered),
  };
});

const KEYBOARD = 300;
let editor: Editor;
let covers: boolean;

function set(shown: boolean) {
  act(() => {
    keyboard.full = shown ? KEYBOARD : 0;
    keyboard.covered = shown && covers ? KEYBOARD : 0;
    for (const listener of keyboard.listeners) listener();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({ element, extensions: pageExtensions(), content: "<p>A</p>" });
  covers = true;
  set(true);
});

afterEach(() => {
  editor.destroy();
  document.body.replaceChildren();
  vi.useRealTimers();
});

const opened = () => {
  const { result } = renderHook(() => usePhoneBlockPanel(editor));
  act(() => {
    expect(result.current.show()).toBe(true);
  });
  return result;
};
const mode = () => editor.view.dom.getAttribute("inputmode");

describe.each([
  ["covers the page", true],
  ["makes the page shorter", false],
])("when the keyboard %s", (_name, over) => {
  beforeEach(() => {
    covers = over;
    set(true);
  });

  it("replaces the keyboard and stays in place until the keyboard returns", () => {
    const panel = opened();
    expect(mode()).toBe("none");
    expect(document.activeElement).toBe(editor.view.dom);
    // No higher than the keyboard while that still shows.
    expect(panel.current.height).toBe(over ? KEYBOARD : 0);
    set(false);
    expect(panel.current).toMatchObject({ phase: "open", height: KEYBOARD, room: KEYBOARD });

    act(() => panel.current.close());
    expect(mode()).toBeNull();
    expect(panel.current).toMatchObject({ phase: "returning", height: KEYBOARD });
    set(true);
    expect(panel.current).toMatchObject({ phase: "closed", height: 0, room: 0 });
  });
});

describe("the panel", () => {
  it("stays closed without a keyboard", () => {
    set(false);
    const { result } = renderHook(() => usePhoneBlockPanel(editor));
    act(() => {
      expect(result.current.show()).toBe(false);
    });
    expect(result.current.phase).toBe("closed");
    expect(mode()).toBeNull();
  });

  it.each([
    ["a tap in the page", () => new MouseEvent("click", { bubbles: true })],
    ["a letter", () => new KeyboardEvent("keydown", { key: "a", bubbles: true })],
    ["Escape", () => new KeyboardEvent("keydown", { key: "Escape", bubbles: true })],
    ["text input without a key press", () => new InputEvent("beforeinput", { bubbles: true })],
  ])("closes on %s", (_name, event) => {
    const panel = opened();
    set(false);
    act(() => {
      editor.view.dom.dispatchEvent(event());
    });
    expect(panel.current.phase).toBe("returning");
    expect(mode()).toBeNull();
  });

  it("keeps the panel open for arrow keys and keyboard shortcuts", () => {
    const panel = opened();
    set(false);
    act(() => {
      for (const init of [{ key: "ArrowDown" }, { key: "b", ctrlKey: true }]) {
        editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true }));
      }
    });
    expect(panel.current.phase).toBe("open");
  });

  it("closes after a delay if the keyboard doesn't return", () => {
    const panel = opened();
    set(false);
    act(() => panel.current.close());
    act(() => vi.advanceTimersByTime(600));
    expect(panel.current.phase).toBe("returning");
    act(() => vi.advanceTimersByTime(200));
    expect(panel.current.phase).toBe("closed");
  });

  it("reopens at the same height while the keyboard is returning", () => {
    const panel = opened();
    set(false);
    act(() => panel.current.close());
    act(() => {
      expect(panel.current.show()).toBe(true);
    });
    expect(panel.current).toMatchObject({ phase: "open", height: KEYBOARD });
    expect(mode()).toBe("none");
  });

  it("closes immediately and allows the keyboard to reopen", () => {
    const panel = opened();
    set(false);
    act(() => panel.current.drop());
    expect(panel.current.phase).toBe("closed");
    expect(mode()).toBeNull();
  });
});
