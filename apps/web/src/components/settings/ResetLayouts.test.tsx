import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { createNidoQueryClient } from "@/api/query-client";
import { demoAnswers } from "@/demo/demo-answers";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { server } from "@/test/msw-server";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { SettingsWindow } from "./SettingsWindow";

const samplesId = demoAnswers.byPath["resources/samples"]?.id ?? "";
const pageId = demoAnswers.byPath["resources/manual-page"]?.id ?? "";
const goneId = "01900000-0000-7000-8000-0000000000ff";

const state = (
  folders: NidoSettings["contents.folderLayouts"],
  connection?: SettingsStreamState["connection"],
) => stateWith({ "contents.folderLayouts": folders }, connection);

const pagesState = (pages: NidoSettings["pages.ownPropertyLayouts"]) =>
  stateWith({ "pages.ownPropertyLayouts": pages });

function stateWith(
  own: Partial<NidoSettings>,
  connection: SettingsStreamState["connection"] = "live",
): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, ...own },
    sources: DEFAULT_SETTING_SOURCES,
    issues: [],
  };
  return { connection, snapshot, ready: true };
}

const openEditor = (settings: SettingsStreamState) =>
  openSettings(settings, "Editor", "Contents mode");

/** A section of the Settings window, with the demo answers for Nests and items. */
function openSettings(settings: SettingsStreamState, category: string, name: string) {
  const queryClient = createNidoQueryClient();
  const tree = (value: SettingsStreamState) => (
    <QueryClientProvider client={queryClient}>
      <SettingsContext.Provider value={value}>
        <SettingsWindow onClose={() => {}} />
      </SettingsContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree(settings));
  const nav = screen.getByRole("navigation", { name: "Settings categories" });
  fireEvent.click(within(nav).getByRole("button", { name: category }));
  const section = screen.getByRole("region", { name });
  return { section, rerender: (value: SettingsStreamState) => view.rerender(tree(value)) };
}

/** The settings edits sent, answered as the API would. */
function recordSaves() {
  const saves: unknown[] = [];
  server.use(
    http.patch("/v1/settings", async ({ request }) => {
      saves.push(await request.json());
      return HttpResponse.json({});
    }),
  );
  return saves;
}

/** The item lookups sent: each `/v1/items` request's IDs, and any `/v1/items/:id` request. */
function recordLookups() {
  const lookups: string[] = [];
  const record = ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/v1/items")) lookups.push(url.pathname + url.search);
  };
  server.events.on("request:start", record);
  return { lookups, stop: () => server.events.removeListener("request:start", record) };
}

const rowTexts = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole("row")
    .map((row) =>
      within(row)
        .queryAllByRole("cell")
        .map((cell) => cell.textContent),
    );

afterEach(() => cleanup());

describe("Reset selections", () => {
  it("lists every folder with its own layout, and Reset all clears them", async () => {
    const saves = recordSaves();
    const { lookups, stop } = recordLookups();
    const folders = {
      [demoAnswers.nest.id]: "list",
      [samplesId]: "list",
      [goneId]: "grid",
    } as const;
    const { section, rerender } = openEditor(state(folders));
    fireEvent.click(within(section).getByRole("button", { name: "Reset selections" }));
    const dialog = await screen.findByRole("dialog", { name: "Reset selections" });
    expect(dialog).toHaveAccessibleDescription(
      "You chose a layout for each of these folders. Select Reset all to make these folders follow the default layout again.",
    );
    expect(
      within(dialog)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Nest", "Folder", "Layout"]);
    await waitFor(() =>
      expect(rowTexts(dialog).slice(1)).toEqual([
        ["Personal", "Top folder", "List"],
        ["Personal", "resources/samples", "List"],
        ["—", "Missing", "Grid"],
      ]),
    );
    expect(within(dialog).getByText("resources/samples").tagName).toBe("CODE");
    // One request for both item IDs; the Nest's top folder is known from the Nests list.
    stop();
    expect(lookups).toEqual([`/v1/items?ids=${samplesId},${goneId}`]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset all" }));
    await waitFor(() =>
      expect(saves).toEqual([{ unset: ["contents.folderLayouts"], client: "web" }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Reset/ })).toBeNull());
    // The stream brings back no folder layouts, so the button goes and focus is on Layout's choice.
    rerender(state({}));
    expect(within(section).queryByRole("button", { name: "Reset selections" })).toBeNull();
    await waitFor(() => expect(within(section).getByRole("radio", { name: "Grid" })).toHaveFocus());
  });

  it("lists every page with its own property layout, and Reset all clears them", async () => {
    const saves = recordSaves();
    const { section, rerender } = openSettings(
      pagesState({ [pageId]: "compact", [goneId]: "hidden" }),
      "Pages",
      "Page mode",
    );
    fireEvent.click(within(section).getByRole("button", { name: "Reset selections" }));
    const dialog = await screen.findByRole("dialog", { name: "Reset selections" });
    expect(dialog).toHaveAccessibleDescription(
      "You chose a layout for each of these pages. Select Reset all to make these pages follow the default layout again.",
    );
    expect(within(dialog).getByRole("columnheader", { name: "Page" })).toBeInTheDocument();
    await waitFor(() =>
      expect(rowTexts(dialog).slice(1)).toEqual([
        ["Personal", "resources/manual-page", "Compact"],
        ["—", "Missing", "Hidden"],
      ]),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset all" }));
    await waitFor(() =>
      expect(saves).toEqual([{ unset: ["pages.ownPropertyLayouts"], client: "web" }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Reset/ })).toBeNull());
    rerender(pagesState({}));
    expect(within(section).queryByRole("button", { name: "Reset selections" })).toBeNull();
    await waitFor(() =>
      expect(within(section).getByRole("combobox", { name: "Property layout" })).toHaveFocus(),
    );
  });

  it("changes nothing on Cancel, and gives focus back to the button", async () => {
    const saves = recordSaves();
    const { section } = openEditor(state({ [samplesId]: "list" }));
    const button = within(section).getByRole("button", { name: "Reset selections" });
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Reset selections" });
    // Reset all first and Cancel last; the story checks Cancel has focus.
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((item) => item.textContent),
    ).toEqual(["Reset all", "Cancel", "Close"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Reset/ })).toBeNull());
    expect(button).toHaveFocus();
    expect(saves).toEqual([]);
  });

  it("says the folders couldn't load, with Try again, rather than showing them as Missing", async () => {
    let fail = true;
    server.use(
      http.get("/v1/items", () =>
        fail ? HttpResponse.json({ error: { code: "internal" } }, { status: 500 }) : undefined,
      ),
    );
    const { section } = openEditor(state({ [samplesId]: "list" }));
    fireEvent.click(within(section).getByRole("button", { name: "Reset selections" }));
    const dialog = await screen.findByRole("dialog", { name: "Reset selections" });
    expect(await within(dialog).findByRole("alert", {}, { timeout: 10_000 })).toHaveTextContent(
      "The folders couldn't be loaded.",
    );
    expect(within(dialog).queryByText("Missing")).toBeNull();

    fail = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(rowTexts(dialog).slice(1)).toEqual([["Personal", "resources/samples", "List"]]),
    );
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("shows known folder paths when old ID records prevent another lookup", async () => {
    const answers = { [samplesId]: demoAnswers.byId[samplesId], [goneId]: null };
    server.use(
      http.get("/v1/items", () =>
        HttpResponse.json({
          items: { ...answers, [samplesId]: { ...answers[samplesId], seen: "0" } },
          unreadable: [goneId],
        }),
      ),
    );
    const { section } = openEditor(state({ [samplesId]: "list", [goneId]: "grid" }));
    fireEvent.click(within(section).getByRole("button", { name: "Reset selections" }));
    const dialog = await screen.findByRole("dialog", { name: "Reset selections" });
    await waitFor(() =>
      expect(rowTexts(dialog).slice(1)).toEqual([
        ["Personal", "resources/samples", "List"],
        ["—", "Path unavailable", "Grid"],
      ]),
    );
  });

  it("can't reset while settings can't be saved", () => {
    const { section } = openEditor(state({ [samplesId]: "list" }, "offline"));
    expect(within(section).getByRole("button", { name: "Reset selections" })).toBeDisabled();
  });
});
