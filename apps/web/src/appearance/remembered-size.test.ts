import { afterEach, describe, expect, it, vi } from "vitest";
import indexHtml from "../../index.html?raw";
import { rememberedSize, rememberSize } from "./remembered-size";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute("data-size");
});

/** Runs index.html's inline script, as the browser does before the first paint. */
function paintFirstFrame() {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const head = new DOMParser().parseFromString(indexHtml, "text/html").head;
  const script = head.querySelector("script:not([src])")?.textContent;
  if (!script) throw new Error("index.html has no inline script.");
  const themeColor = head.querySelector('meta[name="theme-color"]');
  if (!themeColor) throw new Error("index.html has no theme-color meta.");
  document.head.querySelector('meta[name="theme-color"]')?.remove();
  document.head.append(themeColor);
  new Function(script)();
  return document.documentElement.getAttribute("data-size") ?? "normal";
}

describe("remembered size", () => {
  it("paints the size settings chose last", () => {
    rememberSize("large");
    expect(rememberedSize()).toBe("large");
    expect(paintFirstFrame()).toBe("large");

    document.documentElement.removeAttribute("data-size");
    rememberSize("normal");
    expect(rememberedSize()).toBe("normal");
    expect(paintFirstFrame()).toBe("normal");
    expect(document.documentElement).not.toHaveAttribute("data-size");
  });

  it("paints Normal, the default, when nothing usable is remembered", () => {
    expect(rememberedSize()).toBeUndefined();
    expect(paintFirstFrame()).toBe("normal");

    localStorage.setItem("nido.size", "{not json");
    expect(rememberedSize()).toBeUndefined();
    expect(paintFirstFrame()).toBe("normal");

    localStorage.setItem("nido.size", JSON.stringify("huge"));
    expect(rememberedSize()).toBeUndefined();
    expect(paintFirstFrame()).toBe("normal");
  });

  it("paints Normal when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    expect(paintFirstFrame()).toBe("normal");
  });
});
