import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import indexHtml from "../../index.html?raw";
import { bundledThemes } from "@nido/ui";
import { rememberedTheme, rememberTheme } from "./remembered-theme";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.classList.remove("dark");
});

/** Runs index.html's inline script, as the browser does before the first paint. */
function paintFirstFrame(system: "light" | "dark") {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-color-scheme: dark)" && system === "dark",
  }));
  const head = new DOMParser().parseFromString(indexHtml, "text/html").head;
  const script = head.querySelector("script:not([src])")?.textContent;
  if (!script) throw new Error("index.html has no inline script.");
  // The script colors the page's title bar meta, which sits above it.
  const themeColor = head.querySelector('meta[name="theme-color"]');
  if (!themeColor) throw new Error("index.html has no theme-color meta.");
  document.head.querySelector('meta[name="theme-color"]')?.remove();
  document.head.append(themeColor);
  new Function(script)();
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/** The installed app's title bar color the first frame paints. */
const titleBar = () =>
  document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content;

describe("remembered theme", () => {
  it("paints the theme settings chose last, whatever the system", () => {
    rememberTheme("nido-dark");
    expect(rememberedTheme()).toBe("nido-dark");
    expect(paintFirstFrame("light")).toBe("dark");
    expect(titleBar()).toBe(bundledThemes["nido-dark"].chrome);

    document.documentElement.classList.remove("dark");
    rememberTheme("nido-light");
    expect(rememberedTheme()).toBe("nido-light");
    expect(paintFirstFrame("dark")).toBe("light");
    expect(titleBar()).toBe(bundledThemes["nido-light"].chrome);
  });

  it("paints the system's mode at load when settings chose System last", () => {
    rememberTheme("system");
    expect(rememberedTheme()).toBe("system");
    expect(paintFirstFrame("dark")).toBe("dark");

    document.documentElement.classList.remove("dark");
    expect(paintFirstFrame("light")).toBe("light");
  });

  it("paints Light, the default theme, when nothing usable is remembered, whatever the system", () => {
    expect(rememberedTheme()).toBeUndefined();
    expect(paintFirstFrame("dark")).toBe("light");

    localStorage.setItem("nido.themeMode", "{not json");
    expect(rememberedTheme()).toBeUndefined();
    expect(paintFirstFrame("dark")).toBe("light");
  });

  it("paints Light when the browser blocks storage, whatever the system", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    expect(paintFirstFrame("dark")).toBe("light");
  });

  it("opens an installed app's window in Light's title bar color, the default theme", () => {
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(import.meta.dirname, "../../public/manifest.webmanifest"), "utf8"),
    );
    const light = bundledThemes["nido-light"].chrome;
    expect(manifest).toMatchObject({ theme_color: light, background_color: light });
  });
});
