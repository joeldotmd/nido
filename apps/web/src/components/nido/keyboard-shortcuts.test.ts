import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ariaShortcut,
  COMMAND_SHORTCUTS,
  inDialog,
  isCommandShortcut,
  mediaCommand,
  shortcutHint,
  shownShortcut,
  useCommandShortcuts,
  useShortcutHint,
  viewerCommand,
  type ShortcutCommand,
} from "./keyboard-shortcuts";
import { isMacPlatform } from "./use-show-hidden";

const press = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
const maximizes = (init: KeyboardEventInit, mac: boolean) =>
  isCommandShortcut(press(init), "layout.toggleMaximize", mac, false);
/** The hint of the key `command`'s hints show, in a browser tab or an app window. */
const hint = (command: ShortcutCommand, key: string, mac: boolean, appWindow = false) =>
  shortcutHint(shownShortcut(command, mac, appWindow), key, mac);

/** Runs in an app window, or a browser tab, until `change` moves it, telling listeners. */
function stubAppWindow(appWindow: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return appWindow;
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", (text: string) => {
    if (text !== "(display-mode: standalone)") throw new Error(`Unexpected query ${text}`);
    return query;
  });
  return {
    change(next: boolean) {
      appWindow = next;
      act(() => {
        for (const listener of listeners) listener();
      });
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isCommandShortcut", () => {
  it("follows the physical key, whatever the layout types on it", () => {
    // A UK keyboard types # on the key a US keyboard labels \.
    expect(maximizes({ code: "Backslash", key: "#", ctrlKey: true }, false)).toBe(true);
    // The UK key labelled \ is another key.
    expect(maximizes({ code: "IntlBackslash", key: "\\", ctrlKey: true }, false)).toBe(false);
  });

  it("takes ⌘ on macOS and Ctrl elsewhere, without Shift or Alt", () => {
    const key = { code: "Backslash", key: "\\" };
    expect(maximizes({ ...key, metaKey: true }, true)).toBe(true);
    expect(maximizes({ ...key, ctrlKey: true }, true)).toBe(false);
    expect(maximizes({ ...key, metaKey: true }, false)).toBe(false);
    expect(maximizes({ ...key, ctrlKey: true, metaKey: true }, false)).toBe(false);
    expect(maximizes({ ...key, ctrlKey: true, shiftKey: true }, false)).toBe(false);
    expect(maximizes({ ...key, ctrlKey: true, altKey: true }, false)).toBe(false);
    expect(maximizes(key, false)).toBe(false);
  });

  it("closes a tab on Alt+W (Option+W on macOS), by physical key", () => {
    const closes = (init: KeyboardEventInit, mac: boolean) =>
      isCommandShortcut(press(init), "tabs.close", mac, false);
    expect(closes({ code: "KeyW", key: "w", altKey: true }, false)).toBe(true);
    // Option+W types ∑ on a Mac, and an AZERTY keyboard has Z where a US one has W.
    expect(closes({ code: "KeyW", key: "∑", altKey: true }, true)).toBe(true);
    expect(closes({ code: "KeyW", key: "z", altKey: true }, false)).toBe(true);
    expect(closes({ code: "KeyZ", key: "w", altKey: true }, false)).toBe(false);
  });

  it("matches the modifiers exactly, so AltGr and the browser's own keys don't count", () => {
    const closes = (init: KeyboardEventInit, mac: boolean) =>
      isCommandShortcut(press({ code: "KeyW", key: "w", ...init }), "tabs.close", mac, false);
    // Windows reports AltGr as Ctrl+Alt.
    expect(closes({ altKey: true, ctrlKey: true }, false)).toBe(false);
    expect(closes({ altKey: true, metaKey: true }, true)).toBe(false);
    expect(closes({ altKey: true, shiftKey: true }, false)).toBe(false);
    expect(closes({ ctrlKey: true }, false)).toBe(false);
    expect(closes({}, false)).toBe(false);

    const reopens = (init: KeyboardEventInit, mac: boolean) =>
      isCommandShortcut(press({ code: "KeyT", key: "T", ...init }), "tabs.reopen", mac, false);
    expect(reopens({ altKey: true, shiftKey: true }, false)).toBe(true);
    expect(reopens({ altKey: true, shiftKey: true }, true)).toBe(true);
    expect(reopens({ altKey: true }, false)).toBe(false);
    expect(reopens({ ctrlKey: true, shiftKey: true }, false)).toBe(false);
  });

  it("switches to the next tab on Alt+. and the previous one on Alt+, (Option on macOS), by physical key", () => {
    const switches = (
      init: KeyboardEventInit,
      command: "tabs.next" | "tabs.previous",
      mac = false,
    ) => isCommandShortcut(press(init), command, mac, false);
    expect(switches({ code: "Period", key: ".", altKey: true }, "tabs.next")).toBe(true);
    expect(switches({ code: "Comma", key: ",", altKey: true }, "tabs.previous")).toBe(true);
    // Option+. types ≥ on a Mac, and an AZERTY keyboard has : where a US one has the period.
    expect(switches({ code: "Period", key: "≥", altKey: true }, "tabs.next", true)).toBe(true);
    expect(switches({ code: "Period", key: ":", altKey: true }, "tabs.next")).toBe(true);
    expect(switches({ code: "Comma", key: ".", altKey: true }, "tabs.next")).toBe(false);
    // AltGr, as Windows reports it, and Shift leave the key to the keyboard.
    expect(switches({ code: "Period", key: ".", altKey: true, ctrlKey: true }, "tabs.next")).toBe(
      false,
    );
    expect(
      switches({ code: "Comma", key: ";", altKey: true, shiftKey: true }, "tabs.previous"),
    ).toBe(false);
    expect(switches({ code: "Period", key: "." }, "tabs.next")).toBe(false);
  });

  it("moves an item to trash on Delete and deletes it on Shift+Delete, ⌘⌫ and ⌥⌘⌫ on macOS", () => {
    const takes = (
      init: KeyboardEventInit,
      command: "items.moveToTrash" | "items.delete",
      mac = false,
    ) => isCommandShortcut(press(init), command, mac, false);
    expect(takes({ code: "Delete" }, "items.moveToTrash")).toBe(true);
    expect(takes({ code: "Delete", shiftKey: true }, "items.delete")).toBe(true);
    expect(takes({ code: "Backspace", metaKey: true }, "items.moveToTrash", true)).toBe(true);
    expect(takes({ code: "Backspace", metaKey: true, altKey: true }, "items.delete", true)).toBe(
      true,
    );
    // Exactly those modifiers, on each system's own key.
    expect(takes({ code: "Delete", shiftKey: true }, "items.moveToTrash")).toBe(false);
    expect(takes({ code: "Delete" }, "items.delete")).toBe(false);
    expect(takes({ code: "Delete", ctrlKey: true }, "items.moveToTrash")).toBe(false);
    expect(takes({ code: "Backspace" }, "items.moveToTrash")).toBe(false);
    expect(takes({ code: "Backspace", ctrlKey: true }, "items.moveToTrash")).toBe(false);
    expect(takes({ code: "Backspace" }, "items.moveToTrash", true)).toBe(false);
    expect(takes({ code: "Delete" }, "items.moveToTrash", true)).toBe(false);
    expect(takes({ code: "Backspace", metaKey: true }, "items.delete", true)).toBe(false);
  });
});

describe("isCommandShortcut and AltGr", () => {
  const rightAlt = (type: "keydown" | "keyup") =>
    window.dispatchEvent(new KeyboardEvent(type, { code: "AltRight", key: "AltGraph" }));
  const takes = (init: KeyboardEventInit, command: ShortcutCommand, mac: boolean) =>
    isCommandShortcut(press(init), command, mac, false);
  afterEach(() => rightAlt("keyup"));

  it("off a Mac, a Ctrl+Alt key stands back while the right Alt key (AltGr) is held", () => {
    const heading = { code: "Digit2", key: "2", ctrlKey: true, altKey: true };
    // Some browsers say AltGraph is down for any Ctrl+Alt on Windows: the left Alt key still counts.
    expect(takes({ ...heading, modifierAltGraph: true }, "page.heading2", false)).toBe(true);
    rightAlt("keydown");
    expect(takes({ ...heading, key: "²" }, "page.heading2", false)).toBe(false);
    // An Alt key without Ctrl isn't AltGr, so the right Alt key presses it.
    expect(takes({ code: "KeyW", key: "w", altKey: true }, "tabs.close", false)).toBe(true);
    rightAlt("keyup");
    expect(takes(heading, "page.heading2", false)).toBe(true);
  });

  it("on a Mac, Option is Alt, whichever Option key and whatever the browser says of AltGraph", () => {
    rightAlt("keydown");
    const option = { altKey: true, modifierAltGraph: true };
    expect(takes({ code: "KeyW", key: "∑", ...option }, "tabs.close", true)).toBe(true);
    expect(takes({ code: "Period", key: "≥", ...option }, "tabs.next", true)).toBe(true);
    expect(
      takes({ code: "Digit2", key: "™", metaKey: true, ...option }, "page.heading2", true),
    ).toBe(true);
  });
});

describe("isCommandShortcut in an app window", () => {
  const takes = (
    init: KeyboardEventInit,
    command: ShortcutCommand,
    mac: boolean,
    appWindow = true,
  ) => isCommandShortcut(press(init), command, mac, appWindow);

  it("closes on Ctrl+W and reopens on Ctrl+Shift+T, ⌘ on macOS, only in an app window", () => {
    expect(takes({ code: "KeyW", ctrlKey: true }, "tabs.close", false)).toBe(true);
    expect(takes({ code: "KeyW", metaKey: true }, "tabs.close", true)).toBe(true);
    expect(takes({ code: "KeyW", ctrlKey: true }, "tabs.close", true)).toBe(false);
    expect(takes({ code: "KeyT", ctrlKey: true, shiftKey: true }, "tabs.reopen", false)).toBe(true);
    expect(takes({ code: "KeyT", metaKey: true, shiftKey: true }, "tabs.reopen", true)).toBe(true);
    expect(takes({ code: "KeyT", ctrlKey: true }, "tabs.reopen", false)).toBe(false);
    // A browser tab keeps them.
    expect(takes({ code: "KeyW", ctrlKey: true }, "tabs.close", false, false)).toBe(false);
    expect(takes({ code: "KeyT", metaKey: true, shiftKey: true }, "tabs.reopen", true, false)).toBe(
      false,
    );
  });

  it("switches on Ctrl+Tab and Ctrl+Shift+Tab, Control on macOS too, only in an app window", () => {
    for (const mac of [false, true]) {
      expect(takes({ code: "Tab", ctrlKey: true }, "tabs.next", mac)).toBe(true);
      expect(takes({ code: "Tab", ctrlKey: true, shiftKey: true }, "tabs.previous", mac)).toBe(
        true,
      );
      expect(takes({ code: "Tab", ctrlKey: true, shiftKey: true }, "tabs.next", mac)).toBe(false);
      expect(takes({ code: "Tab", ctrlKey: true }, "tabs.next", mac, false)).toBe(false);
    }
    // ⌘+Tab is the Mac's own.
    expect(takes({ code: "Tab", metaKey: true }, "tabs.next", true)).toBe(false);
    expect(takes({ code: "Tab", ctrlKey: true, altKey: true }, "tabs.next", false)).toBe(false);
  });

  it("opens a new chat on Ctrl+N, ⌘ on macOS, only in an app window", () => {
    expect(takes({ code: "KeyN", ctrlKey: true }, "chats.new", false)).toBe(true);
    expect(takes({ code: "KeyN", metaKey: true }, "chats.new", true)).toBe(true);
    expect(takes({ code: "KeyN", ctrlKey: true, shiftKey: true }, "chats.new", false)).toBe(false);
    // A browser tab keeps it for a new window.
    expect(takes({ code: "KeyN", ctrlKey: true }, "chats.new", false, false)).toBe(false);
  });

  it("keeps the Alt keys working", () => {
    expect(takes({ code: "KeyW", altKey: true }, "tabs.close", false)).toBe(true);
    expect(takes({ code: "KeyT", altKey: true, shiftKey: true }, "tabs.reopen", true)).toBe(true);
    expect(takes({ code: "Period", altKey: true }, "tabs.next", false)).toBe(true);
    expect(takes({ code: "Comma", altKey: true }, "tabs.previous", true)).toBe(true);
  });
});

describe("shortcutHint", () => {
  it("shows macOS's symbols in its order, and names joined with + elsewhere", () => {
    expect(hint("layout.toggleMaximize", "\\", true)).toBe("⌘\\");
    expect(hint("layout.toggleMaximize", "\\", false)).toBe("Ctrl+\\");
    expect(hint("tabs.close", "W", true)).toBe("⌥W");
    expect(hint("tabs.close", "W", false)).toBe("Alt+W");
    expect(hint("tabs.reopen", "T", true)).toBe("⌥⇧T");
    expect(hint("tabs.reopen", "T", false)).toBe("Alt+Shift+T");
    expect(hint("items.moveToTrash", "⌫", true)).toBe("⌘⌫");
    expect(hint("items.moveToTrash", "Delete", false)).toBe("Delete");
    expect(hint("items.delete", "⌫", true)).toBe("⌥⌘⌫");
    expect(hint("items.delete", "Delete", false)).toBe("Shift+Delete");
  });

  it("names the keys for aria-keyshortcuts by their US labels", () => {
    expect(ariaShortcut("tabs.close", true, false)).toBe("Alt+W");
    expect(ariaShortcut("tabs.reopen", false, false)).toBe("Alt+Shift+T");
    expect(ariaShortcut("tabs.next", true, false)).toBe("Alt+.");
    expect(ariaShortcut("tabs.previous", false, false)).toBe("Alt+,");
    expect(ariaShortcut("layout.toggleMaximize", true, false)).toBe("Meta+\\");
    expect(ariaShortcut("layout.toggleMaximize", false, false)).toBe("Control+\\");
    expect(ariaShortcut("items.moveToTrash", true, false)).toBe("Meta+Backspace");
    expect(ariaShortcut("items.moveToTrash", false, false)).toBe("Delete");
    expect(ariaShortcut("items.delete", true, false)).toBe("Meta+Alt+Backspace");
    expect(ariaShortcut("items.delete", false, false)).toBe("Shift+Delete");
  });
});

describe("shortcutHint and ariaShortcut in an app window", () => {
  it("show the app window's keys", () => {
    expect(hint("tabs.close", "W", false, true)).toBe("Ctrl+W");
    expect(hint("tabs.close", "W", true, true)).toBe("⌘W");
    expect(hint("tabs.reopen", "T", false, true)).toBe("Ctrl+Shift+T");
    expect(hint("tabs.reopen", "T", true, true)).toBe("⇧⌘T");
    expect(hint("tabs.next", "Tab", false, true)).toBe("Ctrl+Tab");
    expect(hint("tabs.previous", "Tab", true, true)).toBe("⌃⇧Tab");
    expect(hint("layout.toggleMaximize", "\\", false, true)).toBe("Ctrl+\\");
    expect(ariaShortcut("tabs.close", false, true)).toBe("Control+W");
    expect(ariaShortcut("tabs.reopen", true, true)).toBe("Meta+Shift+T");
    expect(ariaShortcut("tabs.next", true, true)).toBe("Control+Tab");
    expect(ariaShortcut("tabs.previous", false, true)).toBe("Control+Shift+Tab");
    expect(ariaShortcut("layout.toggleMaximize", true, true)).toBe("Meta+\\");
  });
});

describe("useCommandShortcuts", () => {
  const closeTab = { code: "KeyW", key: "w", altKey: true, bubbles: true, cancelable: true };
  const pressOn = (target: EventTarget, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", init);
    target.dispatchEvent(event);
    return event;
  };
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("runs the command anywhere, also while typing, and cancels the key", () => {
    const close = vi.fn();
    renderHook(() => useCommandShortcuts({ "tabs.close": close }));
    const field = document.body.appendChild(document.createElement("input"));
    expect(pressOn(field, closeTab).defaultPrevented).toBe(true);
    expect(pressOn(window, closeTab).defaultPrevented).toBe(true);
    expect(close).toHaveBeenCalledTimes(2);
    // Other keys and commands it wasn't given are left alone.
    const reopenTab = { ...closeTab, code: "KeyT", shiftKey: true };
    expect(pressOn(window, reopenTab).defaultPrevented).toBe(false);
  });

  it("runs once while the key is held, still cancelling each repeat", () => {
    const close = vi.fn();
    renderHook(() => useCommandShortcuts({ "tabs.close": close }));
    pressOn(window, closeTab);
    expect(pressOn(window, { ...closeTab, repeat: true }).defaultPrevented).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("lets the browser handle Ctrl/Cmd+F and repeats when search returns false", () => {
    const find = vi.fn<() => boolean>(() => false);
    renderHook(() => useCommandShortcuts({ "source.search": find }));
    const primary = isMacPlatform() ? { metaKey: true } : { ctrlKey: true };
    const init = { code: "KeyF", key: "f", ...primary, bubbles: true, cancelable: true };
    expect(pressOn(window, init).defaultPrevented).toBe(false);
    expect(pressOn(window, { ...init, repeat: true }).defaultPrevented).toBe(false);
    find.mockReturnValue(true);
    expect(pressOn(window, init).defaultPrevented).toBe(true);
    expect(pressOn(window, { ...init, repeat: true }).defaultPrevented).toBe(true);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("does nothing while focus is in a dialog", () => {
    const close = vi.fn();
    renderHook(() => useCommandShortcuts({ "tabs.close": close }));
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    const field = dialog.appendChild(document.createElement("input"));
    expect(pressOn(field, closeTab).defaultPrevented).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });

  it("runs a shortcut from a toast unless another dialog is open", () => {
    const close = vi.fn();
    renderHook(() => useCommandShortcuts({ "tabs.close": close }));
    const shown = document.body.appendChild(document.createElement("div"));
    shown.setAttribute("role", "dialog");
    shown.dataset.slot = "toast";
    const button = shown.appendChild(document.createElement("button"));
    pressOn(button, closeTab);
    expect(close).toHaveBeenCalledTimes(1);
    // An open dialog still blocks shortcuts when focus is in a toast.
    document.body.appendChild(document.createElement("div")).setAttribute("role", "dialog");
    pressOn(button, closeTab);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("runs the latest command it was given", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ close }) => useCommandShortcuts({ "tabs.close": close }), {
      initialProps: { close: first },
    });
    rerender({ close: second });
    pressOn(window, closeTab);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  describe("in an app window", () => {
    // ⌘ on macOS, Ctrl elsewhere.
    const primary = () => (isMacPlatform() ? { metaKey: true } : { ctrlKey: true });
    const appClose = () => ({ ...closeTab, altKey: false, ...primary() });

    it("runs a command on its app window key too, and leaves that key to a browser tab", () => {
      const close = vi.fn();
      const window_ = stubAppWindow(false);
      renderHook(() => useCommandShortcuts({ "tabs.close": close }));
      expect(pressOn(window, appClose()).defaultPrevented).toBe(false);
      expect(close).not.toHaveBeenCalled();
      window_.change(true);
      expect(pressOn(window, appClose()).defaultPrevented).toBe(true);
      expect(pressOn(window, closeTab).defaultPrevented).toBe(true);
      expect(close).toHaveBeenCalledTimes(2);
    });

    it("lets the app window key through when the command has nothing to do", () => {
      const close = vi.fn(() => false);
      stubAppWindow(true);
      renderHook(() => useCommandShortcuts({ "tabs.close": close }));
      // Ctrl+W goes on to close the window; Alt+W is still cancelled, so Option+W types nothing.
      expect(pressOn(window, appClose()).defaultPrevented).toBe(false);
      expect(pressOn(window, closeTab).defaultPrevented).toBe(true);
      expect(close).toHaveBeenCalledTimes(2);
      // A held key's repeats are cancelled, so the window doesn't close after the last tab.
      expect(pressOn(window, { ...appClose(), repeat: true }).defaultPrevented).toBe(true);
    });

    it("cancels the app window key in a dialog, without running the command", () => {
      const close = vi.fn();
      stubAppWindow(true);
      renderHook(() => useCommandShortcuts({ "tabs.close": close }));
      const dialog = document.body.appendChild(document.createElement("div"));
      dialog.setAttribute("role", "dialog");
      const field = dialog.appendChild(document.createElement("input"));
      expect(pressOn(field, appClose()).defaultPrevented).toBe(true);
      expect(pressOn(field, closeTab).defaultPrevented).toBe(false);
      expect(close).not.toHaveBeenCalled();
    });

    it("gives the command the key pressed", () => {
      const next = vi.fn();
      stubAppWindow(true);
      renderHook(() => useCommandShortcuts({ "tabs.next": next }));
      const switchKey = { code: "Tab", key: "Tab", ctrlKey: true, bubbles: true, cancelable: true };
      const event = pressOn(window, switchKey);
      expect(event.defaultPrevented).toBe(true);
      expect(next).toHaveBeenCalledExactlyOnceWith(event);
    });
  });
});

describe("viewerCommand", () => {
  it("answers the viewer's keys alone or with Shift, by physical key", () => {
    expect(viewerCommand(press({ code: "Equal", key: "=" }))).toBe("preview.zoomIn");
    expect(viewerCommand(press({ code: "Equal", key: "+", shiftKey: true }))).toBe(
      "preview.zoomIn",
    );
    expect(viewerCommand(press({ code: "NumpadSubtract", key: "-" }))).toBe("preview.zoomOut");
    expect(viewerCommand(press({ code: "Digit0", key: "0" }))).toBe("preview.actualSize");
    expect(viewerCommand(press({ code: "KeyF", key: "f" }))).toBe("preview.fit");
    expect(viewerCommand(press({ code: "ArrowUp", key: "ArrowUp", shiftKey: true }))).toBe(
      "preview.panUp",
    );
    expect(viewerCommand(press({ code: "KeyQ", key: "q" }))).toBeNull();
  });

  it("leaves Ctrl, ⌘ and Alt with these keys to the browser", () => {
    expect(viewerCommand(press({ code: "Equal", ctrlKey: true }))).toBeNull();
    expect(viewerCommand(press({ code: "Minus", metaKey: true }))).toBeNull();
    expect(viewerCommand(press({ code: "Digit0", altKey: true }))).toBeNull();
  });
});

describe("mediaCommand", () => {
  it("answers the player's keys by physical key", () => {
    expect(mediaCommand(press({ code: "Space", key: " " }))).toBe("media.playPause");
    expect(mediaCommand(press({ code: "KeyK", key: "k" }))).toBe("media.playPause");
    expect(mediaCommand(press({ code: "ArrowLeft", key: "ArrowLeft" }))).toBe("media.back");
    expect(mediaCommand(press({ code: "ArrowRight", key: "ArrowRight" }))).toBe("media.forward");
    expect(mediaCommand(press({ code: "KeyM", key: "m" }))).toBe("media.mute");
    expect(mediaCommand(press({ code: "KeyC", key: "c" }))).toBe("media.captions");
    expect(mediaCommand(press({ code: "KeyF", key: "f" }))).toBe("media.fullScreen");
    // ↑, ↓, + and − stay the viewer's.
    expect(mediaCommand(press({ code: "ArrowUp", key: "ArrowUp" }))).toBeNull();
    expect(mediaCommand(press({ code: "Equal", key: "=" }))).toBeNull();
  });

  it("jumps to a tenth of the file for each digit, 0 for the start", () => {
    expect(mediaCommand(press({ code: "Digit0", key: "0" }))).toEqual({ jumpTo: 0 });
    expect(mediaCommand(press({ code: "Digit3", key: "3" }))).toEqual({ jumpTo: 0.3 });
    expect(mediaCommand(press({ code: "Numpad9", key: "9" }))).toEqual({ jumpTo: 0.9 });
  });

  it("leaves Ctrl, ⌘ and Alt with these keys to the browser", () => {
    expect(mediaCommand(press({ code: "Space", ctrlKey: true }))).toBeNull();
    expect(mediaCommand(press({ code: "Digit1", metaKey: true }))).toBeNull();
    expect(mediaCommand(press({ code: "KeyM", altKey: true }))).toBeNull();
  });
});

describe("useShortcutHint", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "keyboard");
  });

  it("names the key as this keyboard labels it, where the browser can tell", async () => {
    Object.defineProperty(navigator, "keyboard", {
      configurable: true,
      value: { getLayoutMap: () => Promise.resolve(new Map([["Backslash", "#"]])) },
    });
    const { result } = renderHook(() => useShortcutHint("layout.toggleMaximize"));
    await waitFor(() =>
      expect(result.current).toBe(hint("layout.toggleMaximize", "#", isMacPlatform())),
    );
  });

  it("names the US key where the browser can't read the layout", () => {
    const { result } = renderHook(() => useShortcutHint("layout.toggleMaximize"));
    expect(result.current).toBe(hint("layout.toggleMaximize", "\\", isMacPlatform()));
  });

  it("names a letter key by its letter", () => {
    const { result } = renderHook(() => useShortcutHint("tabs.reopen"));
    expect(result.current).toBe(hint("tabs.reopen", "T", isMacPlatform()));
  });

  it("shows ⌫ on macOS and names Delete elsewhere", () => {
    const platform = vi.spyOn(navigator, "platform", "get");
    try {
      platform.mockReturnValue("MacIntel");
      expect(renderHook(() => useShortcutHint("items.delete")).result.current).toBe("⌥⌘⌫");
      platform.mockReturnValue("Win32");
      expect(renderHook(() => useShortcutHint("items.delete")).result.current).toBe("Shift+Delete");
    } finally {
      platform.mockRestore();
    }
  });

  it("shows the app window's key in an app window, following the window as it changes", () => {
    const window_ = stubAppWindow(false);
    const { result } = renderHook(() => useShortcutHint("tabs.next"));
    expect(result.current).toBe(hint("tabs.next", ".", isMacPlatform()));
    window_.change(true);
    expect(result.current).toBe(hint("tabs.next", "Tab", isMacPlatform(), true));
  });
});

it("detects a dialog even when the key event targets the document body", () => {
  const dialog = document.createElement("dialog");
  const field = dialog.appendChild(document.createElement("input"));
  expect(inDialog(field)).toBe(true);
  expect(inDialog(document.createElement("input"))).toBe(false);
  document.body.append(dialog);
  dialog.showModal();
  expect(inDialog(document.body)).toBe(true);
  dialog.close();
  expect(inDialog(document.body)).toBe(false);
  dialog.remove();
});

describe("Undo and Redo shortcuts", () => {
  const press = (code: string, key: string, init: KeyboardEventInit = {}) =>
    new KeyboardEvent("keydown", { code, key, ctrlKey: true, ...init });
  const commands = ["changes.undo", "changes.redo", "tabs.close"] as const;
  /**
   * Return the first matching command in the order `useCommandShortcuts` checks them in an app
   * window.
   */
  const runs = (event: KeyboardEvent, mac = false) =>
    commands.find((command) => isCommandShortcut(event, command, mac, true));

  it("uses Ctrl+Z, Ctrl+Shift+Z, and Ctrl+Y outside macOS and only ⌘Z and ⌘⇧Z on macOS", () => {
    expect(runs(press("KeyZ", "z"))).toBe("changes.undo");
    expect(runs(press("KeyZ", "Z", { shiftKey: true }))).toBe("changes.redo");
    expect(runs(press("KeyY", "y"))).toBe("changes.redo");
    const command = { ctrlKey: false, metaKey: true };
    expect(runs(press("KeyZ", "z", command), true)).toBe("changes.undo");
    expect(runs(press("KeyZ", "z", { ...command, shiftKey: true }), true)).toBe("changes.redo");
    expect(runs(press("KeyY", "y", command), true)).toBeUndefined();
  });

  it.each([
    ["German", "KeyY", "z", "changes.undo"],
    ["German", "KeyZ", "y", "changes.redo"],
    ["French", "KeyW", "z", "changes.undo"],
    ["French", "KeyZ", "w", undefined],
    ["Russian", "KeyZ", "я", "changes.undo"],
    ["Russian", "KeyY", "н", "changes.redo"],
  ])("matches Undo and Redo on a %s keyboard when %s produces %s", (_, code, key, command) => {
    expect(runs(press(code, key))).toBe(command);
  });

  it("checks Undo before Close tab so Ctrl+Z works on French keyboards", () => {
    const names = Object.keys(COMMAND_SHORTCUTS);
    expect(names.indexOf("changes.undo")).toBeLessThan(names.indexOf("tabs.close"));
  });
});
