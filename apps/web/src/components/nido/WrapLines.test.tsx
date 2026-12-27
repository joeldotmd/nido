import { TooltipProvider } from "@nido/ui";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoItem } from "../../../.storybook/demo-items";
import { storyWorkspace } from "../../../.storybook/story-router";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { EditorActions } from "./EditorActions";
import { InPanel } from "./in-panel";
import { SourceViewer } from "./SourceViewer";
import { WorkspaceContext } from "./workspace-context";

const { saveSettings } = vi.hoisted(() => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock("@/settings/settings-api", () => ({ saveSettings }));

afterEach(() => {
  cleanup();
  saveSettings.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Settings as the API sends them, with wrap on or off. */
const settings = (wrap: boolean): SettingsStreamState => ({
  connection: "live",
  ready: true,
  snapshot: {
    status: "ok",
    client: null,
    revision: "r",
    values: { ...DEFAULT_SETTING_VALUES, "source.wrapLongLines": wrap },
    sources: DEFAULT_SETTING_SOURCES,
    issues: [],
  },
});

/** Open More actions in `mode` and return the row labels, using "—" for separators. */
async function openMenu(
  mode: "source" | "preview",
  state: SettingsStreamState,
  shown: ReactNode = null,
  place: (panel: ReactNode) => ReactNode = (panel) => panel,
) {
  render(
    <SettingsContext value={state}>
      <WorkspaceContext value={storyWorkspace}>
        <TooltipProvider>
          {place(
            <>
              <EditorActions
                mode={mode}
                availableModes={["source", "preview"]}
                onModeChange={vi.fn()}
                onShowDetails={vi.fn()}
                item={demoItem("resources/samples/script.ts")}
              />
              {shown}
            </>,
          )}
        </TooltipProvider>
      </WorkspaceContext>
    </SettingsContext>,
  );
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  const menu = await screen.findByRole("menu");
  return [...menu.querySelectorAll("[role^=menuitem], [role=separator]")].map((row) =>
    row.getAttribute("role") === "separator" ? "—" : row.textContent,
  );
}
const wrapRow = () => screen.getByRole("menuitemcheckbox", { name: /^Wrap lines/ });

describe("Wrap lines", () => {
  it("appears in its own group between Download and History only in Source mode", async () => {
    const rows = await openMenu("source", settings(true));
    const at = rows.findIndex((row) => row?.startsWith("Wrap lines"));
    expect(rows.slice(at - 2, at + 3)).toEqual([
      "Download",
      "—",
      "Wrap linesAlt+Z",
      "—",
      "History",
    ]);
    cleanup();
    expect((await openMenu("preview", settings(true))).join()).not.toContain("Wrap lines");
  });

  it("shows the saved state and saves each change", async () => {
    await openMenu("source", settings(true));
    expect(wrapRow()).toHaveAttribute("aria-checked", "true");
    expect(wrapRow()).toHaveAttribute("aria-keyshortcuts", "Alt+Z");
    fireEvent.click(wrapRow());
    expect(saveSettings).toHaveBeenCalledExactlyOnceWith({ "source.wrapLongLines": false });

    cleanup();
    saveSettings.mockClear();
    await openMenu("source", settings(false));
    expect(wrapRow()).toHaveAttribute("aria-checked", "false");
    fireEvent.click(wrapRow());
    expect(saveSettings).toHaveBeenCalledExactlyOnceWith({ "source.wrapLongLines": true });
  });

  it("is disabled when settings cannot be saved", async () => {
    await openMenu("source", { ...settings(true), connection: "offline" });
    expect(wrapRow()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(wrapRow());
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("lets text fields handle Option+Z on macOS and toggles wrapping elsewhere", () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const show = () =>
      render(
        <SettingsContext value={settings(true)}>
          <input aria-label="Search files" />
          <SourceViewer source="text" />
        </SettingsContext>,
      );
    // `fireEvent` returns false if the handler prevents the default action.
    const pressOn = (target: Element) => fireEvent.keyDown(target, { code: "KeyZ", altKey: true });
    show();
    expect(pressOn(screen.getByRole("textbox", { name: "Search files" }))).toBe(true);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(pressOn(screen.getByLabelText("Source viewer"))).toBe(false);
    expect(saveSettings).toHaveBeenCalledTimes(1);

    cleanup();
    platform.mockReturnValue("Linux");
    show();
    expect(pressOn(screen.getByRole("textbox", { name: "Search files" }))).toBe(false);
    expect(saveSettings).toHaveBeenCalledTimes(2);
  });
});

describe("Find", () => {
  const phone = () => {
    const matchMedia = window.matchMedia.bind(window);
    vi.stubGlobal("matchMedia", (query: string) =>
      query === "(max-width: 639px)"
        ? Object.defineProperty(matchMedia(query), "matches", { value: true })
        : matchMedia(query),
    );
    // happy-dom doesn't calculate layout, so give the viewer a visible rectangle.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(0, 0, 1, 1),
    ] as unknown as DOMRectList);
  };
  const viewer = <SourceViewer source="text" />;

  it("appears above Wrap lines on phones and focuses the search field", async () => {
    phone();
    const rows = await openMenu("source", settings(true), viewer);
    const at = rows.indexOf("Find");
    expect(rows.slice(at - 1, at + 3)).toEqual(["—", "Find", "Wrap linesAlt+Z", "—"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Find" }));
    // Check focus before the next task. The tap can still open the keyboard here.
    await Promise.resolve();
    expect(screen.getByRole("textbox", { name: "Search text" })).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Search text" })).toHaveFocus();
  });

  it("selects the restored text in the search field on phones", async () => {
    phone();
    const kept = { anchor: 0, head: 5, scroll: null };
    await openMenu(
      "source",
      settings(true),
      <SourceViewer source="alpha beta" place={{ kept: () => kept, keep: vi.fn() }} />,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Find" }));
    const field = await screen.findByRole<HTMLInputElement>("textbox", { name: "Search text" });
    await waitFor(() => expect(field).toHaveValue("alpha"));
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 5]);
  });

  it("stays hidden on wider screens or when Source has no text to show", async () => {
    expect(await openMenu("source", settings(true), viewer)).not.toContain("Find");
    cleanup();
    phone();
    expect(await openMenu("source", settings(true))).not.toContain("Find");
  });

  it("searches the file in a side panel when it opens as a dialog", async () => {
    phone();
    // In narrow windows, `SidePanel` leaves the main panel behind a dialog without `data-panel`.
    const rows = await openMenu("source", settings(true), viewer, (panel) => (
      <>
        <section data-panel="main">
          <SourceViewer source="main" />
        </section>
        <div role="dialog" aria-label="Right panel">
          <div data-held-page>
            <InPanel value>{panel}</InPanel>
          </div>
        </div>
      </>
    ));
    expect(rows).toContain("Find");
    fireEvent.click(screen.getByRole("menuitem", { name: "Find" }));
    const search = await screen.findByRole("search");
    expect(screen.getByRole("dialog", { name: "Right panel" })).toContainElement(search);
  });
});
