import { describe, expect, test } from "bun:test";
import { keyboardOverlay, type OverlayKeyboard } from "./keyboard-overlay";

/** A stand-in phone keyboard: `move` changes its height and says so, as Chromium does. */
class FakeKeyboard extends EventTarget implements OverlayKeyboard {
  overlaysContent = false;
  height = 0;
  get boundingRect() {
    return { height: this.height };
  }
  move(height: number) {
    this.height = height;
    this.dispatchEvent(new Event("geometrychange"));
  }
}

function setUp() {
  const keyboard = new FakeKeyboard();
  const heights: number[] = [];
  const overlay = keyboardOverlay(keyboard, (height) => heights.push(height));
  return {
    keyboard,
    show: () => keyboard.move(300),
    hide: () => keyboard.move(0),
    heights,
    overlay,
  };
}

describe("keyboardOverlay", () => {
  test("the keyboard covers the page while the box has focus, and reports its height", () => {
    const { keyboard, show, heights, overlay } = setUp();
    overlay.focus();
    expect(keyboard.overlaysContent).toBe(true);
    show();
    expect(heights).toEqual([300]);
  });

  test("Back or the hide key: the box keeps focus, and goes back down when the keyboard closes", () => {
    const { keyboard, show, hide, heights, overlay } = setUp();
    overlay.focus();
    show();
    hide();
    expect(heights).toEqual([300, 0]);
    // The box still has focus, so the keyboard covers the page again when it reopens.
    expect(keyboard.overlaysContent).toBe(true);
    show();
    expect(heights).toEqual([300, 0, 300]);
  });

  test("a tap outside: the box goes down at once, and the overlay ends once the keyboard has closed", () => {
    const { keyboard, show, hide, heights, overlay } = setUp();
    overlay.focus();
    show();
    overlay.blur(false);
    expect(heights).toEqual([300, 0]);
    // Still open while the keyboard slides away, so the browser's keyboard size doesn't go stale.
    expect(keyboard.overlaysContent).toBe(true);
    hide();
    expect(keyboard.overlaysContent).toBe(false);
    // Off means off: a later keyboard is the browser's again, and the box doesn't move.
    show();
    expect(heights).toEqual([300, 0]);
  });

  test("losing focus with no keyboard open ends the overlay at once", () => {
    const { keyboard, heights, overlay } = setUp();
    overlay.focus();
    overlay.blur(false);
    expect(keyboard.overlaysContent).toBe(false);
    expect(heights).toEqual([]);
  });

  test("focus moving to another field ends the overlay at once, as the keyboard stays open for it", () => {
    const { keyboard, show, heights, overlay } = setUp();
    overlay.focus();
    show();
    overlay.blur(true);
    expect(keyboard.overlaysContent).toBe(false);
    expect(heights).toEqual([300, 0]);
  });

  test("focus coming from another field with the keyboard already open lifts the box at once", () => {
    const { keyboard, show, heights, overlay } = setUp();
    show();
    overlay.focus();
    expect(keyboard.overlaysContent).toBe(true);
    expect(heights).toEqual([300]);
  });

  test("refocusing while the keyboard is still closing keeps the overlay", () => {
    const { keyboard, show, hide, heights, overlay } = setUp();
    overlay.focus();
    show();
    overlay.blur(false);
    overlay.focus();
    expect(heights).toEqual([300, 0, 300]);
    hide();
    expect(keyboard.overlaysContent).toBe(true);
    expect(heights).toEqual([300, 0, 300, 0]);
  });

  test("going away ends the overlay, even with the keyboard open", () => {
    const { keyboard, show, overlay } = setUp();
    overlay.focus();
    show();
    overlay.dispose();
    expect(keyboard.overlaysContent).toBe(false);
  });

  test("without the VirtualKeyboard API it does nothing", () => {
    const heights: number[] = [];
    const overlay = keyboardOverlay(undefined, (height) => heights.push(height));
    overlay.focus();
    overlay.blur(false);
    overlay.dispose();
    expect(heights).toEqual([]);
  });
});
