import { afterEach, describe, expect, it, vi } from "vitest";
import indexHtml from "../../index.html?raw";
import { rememberedStyleTemplate, rememberStyleTemplate } from "./remembered-style-template";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute("data-style-template");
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
  return document.documentElement.getAttribute("data-style-template") ?? "luma";
}

describe("remembered style template", () => {
  it("paints the style template settings chose last", () => {
    rememberStyleTemplate("rhea");
    expect(rememberedStyleTemplate()).toBe("rhea");
    expect(paintFirstFrame()).toBe("rhea");

    document.documentElement.removeAttribute("data-style-template");
    rememberStyleTemplate("luma");
    expect(rememberedStyleTemplate()).toBe("luma");
    expect(paintFirstFrame()).toBe("luma");
    expect(document.documentElement).not.toHaveAttribute("data-style-template");
  });

  it("paints Luma, the default, when nothing usable is remembered", () => {
    expect(rememberedStyleTemplate()).toBeUndefined();
    expect(paintFirstFrame()).toBe("luma");

    localStorage.setItem("nido.styleTemplate", "{not json");
    expect(rememberedStyleTemplate()).toBeUndefined();
    expect(paintFirstFrame()).toBe("luma");

    localStorage.setItem("nido.styleTemplate", JSON.stringify('rhea" onload="x'));
    expect(rememberedStyleTemplate()).toBeUndefined();
    expect(paintFirstFrame()).toBe("luma");
  });

  it("paints Luma when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    expect(paintFirstFrame()).toBe("luma");
  });
});
