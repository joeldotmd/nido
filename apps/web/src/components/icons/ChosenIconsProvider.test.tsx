import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import { cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ICON_DATA_BASE } from "virtual:nido-icon-data";
import { resetIconDrawingsForTests, UiIcon } from "@nido/ui";
import { SettingsContext } from "@/settings/settings-context";
import { chosenIconSources } from "./chosen-icons";
import { ChosenIconsProvider } from "./ChosenIconsProvider";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function snapshot(overrides: NidoSettings["appearance.iconOverrides"]): SettingsSnapshot {
  return {
    status: "ok",
    revision: "a".repeat(64),
    client: null,
    values: {
      ...DEFAULT_SETTING_VALUES,
      "appearance.iconOverrides": overrides,
    },
    sources: {
      ...DEFAULT_SETTING_SOURCES,
      "appearance.iconOverrides": "file",
    },
    issues: [],
  };
}

function withSettings(value: SettingsSnapshot, children: ReactNode) {
  return (
    <SettingsContext.Provider value={{ connection: "live", snapshot: value, ready: true }}>
      <ChosenIconsProvider>{children}</ChosenIconsProvider>
    </SettingsContext.Provider>
  );
}

const firstPath = (container: HTMLElement) => container.querySelector("path")?.getAttribute("d");

afterEach(() => {
  cleanup();
  resetIconDrawingsForTests();
  vi.unstubAllGlobals();
});

describe("UiIcon with icon overrides", () => {
  const defaultHome = () => firstPath(render(<UiIcon icon="ui.home" />).container);

  it("draws a bundled pick instead of the default", () => {
    const before = defaultHome();
    cleanup();
    const { container } = render(
      withSettings(
        snapshot({ "nido-default": { "ui.home": { library: "solar", name: "star" } } }),
        <UiIcon icon="ui.home" />,
      ),
    );
    expect(firstPath(container)).not.toBe(before);
    expect(container.querySelector("svg")).toHaveClass("solar-star-linear");
  });

  it("changes roles that inherit from an overridden role", () => {
    const { container } = render(
      withSettings(
        snapshot({ "nido-default": { "nido.project": { library: "solar", name: "star" } } }),
        <UiIcon icon="ui.navigation.projects" />,
      ),
    );
    expect(container.querySelector("svg")).toHaveClass("solar-star-linear");
  });

  it("draws a pick from the icon data files once it loads", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === `${ICON_DATA_BASE}hugeicons/icons/Rocket01Icon.json`
          ? new Response(
              JSON.stringify({ name: "Rocket01Icon", drawing: [["path", { d: "M9 9" }]] }),
            )
          : new Response("", { status: 404 }),
      ),
    );
    const { container } = render(
      withSettings(
        snapshot({
          "nido-default": { "ui.search": { library: "hugeicons", name: "Rocket01Icon" } },
        }),
        <UiIcon icon="ui.search" />,
      ),
    );
    await waitFor(() => expect(firstPath(container)).toBe("M9 9"));
  });

  it("keeps the default when a pick can't be loaded", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const before = defaultHome();
    cleanup();
    const { container } = render(
      withSettings(
        snapshot({ "nido-default": { "ui.home": { library: "lucide", name: "Nowhere" } } }),
        <UiIcon icon="ui.home" />,
      ),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(firstPath(container)).toBe(before);
  });

  it("ignores overrides for another interface icon theme", () => {
    const before = defaultHome();
    cleanup();
    const { container } = render(
      withSettings(
        snapshot({ "another-theme": { "ui.home": { library: "solar", name: "star" } } }),
        <UiIcon icon="ui.home" />,
      ),
    );
    expect(firstPath(container)).toBe(before);
  });
});

describe("chosenIconSources", () => {
  it("lists only the current theme's picks that Nido doesn't bundle", () => {
    expect(
      chosenIconSources(
        snapshot({
          "nido-default": {
            "ui.home": { library: "lucide", name: "Home" },
            "ui.search": { library: "solar", name: "magnifier" },
          },
          "another-theme": { "ui.settings": { library: "lucide", name: "Cog" } },
        }),
      ),
    ).toEqual([{ library: "lucide", name: "Home" }]);
    expect(chosenIconSources(null)).toEqual([]);
  });
});
