import { TooltipProvider } from "@nido/ui";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoItem } from "../../../.storybook/demo-items";
import { storyWorkspace } from "../../../.storybook/story-router";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { EditorActions } from "./EditorActions";
import { SourceViewer } from "./SourceViewer";
import { WorkspaceContext } from "./workspace-context";

const { saveSettings } = vi.hoisted(() => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock("@/settings/settings-api", () => ({ saveSettings }));

afterEach(() => {
  cleanup();
  saveSettings.mockClear();
  vi.restoreAllMocks();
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
async function openMenu(mode: "source" | "preview", state: SettingsStreamState) {
  render(
    <SettingsContext value={state}>
      <WorkspaceContext value={storyWorkspace}>
        <TooltipProvider>
          <EditorActions
            mode={mode}
            availableModes={["source", "preview"]}
            onModeChange={vi.fn()}
            onShowDetails={vi.fn()}
            item={demoItem("resources/samples/script.ts")}
          />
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
