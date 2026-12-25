import { describe, expect, it } from "vitest";
import { opensNewTab } from "./open-item";

const click = { ctrlKey: false, metaKey: false, button: 0 };

describe("opensNewTab", () => {
  it("opens in the current tab on a plain click", () => {
    expect(opensNewTab({ gesture: click }, false)).toBe(false);
    expect(opensNewTab({}, false)).toBe(false);
  });

  it("opens a new tab on Ctrl+click, ⌘+click and the middle button", () => {
    expect(opensNewTab({ gesture: { ...click, ctrlKey: true } }, false)).toBe(true);
    expect(opensNewTab({ gesture: { ...click, metaKey: true } }, false)).toBe(true);
    expect(opensNewTab({ gesture: { ...click, button: 1 } }, false)).toBe(true);
  });

  it("opens a new tab when asked, or always with editor.openInNewTab on", () => {
    expect(opensNewTab({ newTab: true }, false)).toBe(true);
    expect(opensNewTab({ gesture: click }, true)).toBe(true);
  });
});
