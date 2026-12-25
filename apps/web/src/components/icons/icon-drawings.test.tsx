// `@nido/ui`'s icon drawing loader, tested here, where the DOM test setup and this build's icon
// data folder are.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ICON_DATA_BASE } from "virtual:nido-icon-data";
import {
  loadIconDrawing as loadFromBase,
  loadIconDrawings as loadAllFromBase,
  resetIconDrawingsForTests,
  UiIconProvider,
  useIconDrawing,
} from "@nido/ui";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const house = [["path", { d: "M1" }]];
const files: Record<string, unknown> = {
  "lucide/icons/House.json": { name: "House", drawing: house },
  "lucide/old-names.json": { Home: "House", HomeIcon: "House" },
  "lucide/icons/Broken.json": { name: "Broken", drawing: "not a drawing" },
  "solar/icons/home.json": { name: "home", drawing: { linear: house, bold: house } },
};

let fetchMock: ReturnType<typeof vi.fn>;

function serve(htmlForMissing = false) {
  fetchMock = vi.fn(async (url: string) => {
    const path = url.slice(ICON_DATA_BASE.length);
    if (path in files) return new Response(JSON.stringify(files[path]));
    // A single-page-app host answers unknown paths with its page.
    return htmlForMissing
      ? new Response("<!doctype html>", { headers: { "content-type": "text/html" } })
      : new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
}

const requested = () =>
  fetchMock.mock.calls.map(([url]) => String(url).slice(ICON_DATA_BASE.length));

const loadIconDrawing = (source: Parameters<typeof loadFromBase>[1]) =>
  loadFromBase(ICON_DATA_BASE, source);
const loadIconDrawings = (sources: Parameters<typeof loadAllFromBase>[1]) =>
  loadAllFromBase(ICON_DATA_BASE, sources);

// The Web app gives this build's icon data folder, as `ChosenIconsProvider` does.
const withDataBase = ({ children }: { children: ReactNode }) => (
  <UiIconProvider overrides={{}} dataBase={ICON_DATA_BASE}>
    {children}
  </UiIconProvider>
);

function drawingOf(source: Parameters<typeof useIconDrawing>[0]) {
  return renderHook(() => useIconDrawing(source), { wrapper: withDataBase }).result;
}

beforeEach(() => serve());

afterEach(() => {
  resetIconDrawingsForTests();
  vi.unstubAllGlobals();
});

describe("icon drawings", () => {
  it("loads a main name's file and asks for JSON", async () => {
    const result = drawingOf({ library: "lucide", name: "House" });
    await waitFor(() => expect(result.current).toEqual(house));
    expect(requested()).toEqual(["lucide/icons/House.json"]);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ headers: { accept: "application/json" } });
  });

  it("draws an old name's main icon, reading the old-name map once", async () => {
    await loadIconDrawings([
      { library: "lucide", name: "Home" },
      { library: "lucide", name: "HomeIcon" },
    ]);
    expect(drawingOf({ library: "lucide", name: "Home" }).current).toEqual(house);
    expect(drawingOf({ library: "lucide", name: "HomeIcon" }).current).toEqual(house);
    expect(requested().filter((path) => path === "lucide/old-names.json")).toHaveLength(1);
  });

  it("finds old names when a missing file is answered with a page instead of a 404", async () => {
    serve(true);
    await loadIconDrawing({ library: "lucide", name: "Home" });
    expect(drawingOf({ library: "lucide", name: "Home" }).current).toEqual(house);
  });

  it("loads Solar's two styles", async () => {
    await loadIconDrawing({ library: "solar", name: "home" });
    expect(drawingOf({ library: "solar", name: "home" }).current).toEqual({
      linear: house,
      bold: house,
    });
  });

  it("gives nothing for unknown names and invalid files", async () => {
    await loadIconDrawings([
      { library: "lucide", name: "Nowhere" },
      { library: "lucide", name: "Broken" },
    ]);
    expect(drawingOf({ library: "lucide", name: "Nowhere" }).current).toBeUndefined();
    expect(drawingOf({ library: "lucide", name: "Broken" }).current).toBeUndefined();
  });

  it("loads nothing without a data folder", async () => {
    const { result } = renderHook(() => useIconDrawing({ library: "lucide", name: "House" }));
    await Promise.resolve();
    expect(result.current).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never puts an unsafe name in a URL", async () => {
    await loadIconDrawing({ library: "lucide", name: "../index" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shares one request between concurrent loads", async () => {
    await Promise.all([
      loadIconDrawing({ library: "lucide", name: "House" }),
      loadIconDrawing({ library: "lucide", name: "House" }),
    ]);
    expect(requested()).toEqual(["lucide/icons/House.json"]);
  });

  it("gives nothing when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await loadIconDrawing({ library: "lucide", name: "House" });
    expect(drawingOf({ library: "lucide", name: "House" }).current).toBeUndefined();
  });
});
