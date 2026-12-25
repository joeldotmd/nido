import { compactId } from "@nido/core/addresses";
import type { ItemListing } from "@nido/core/content-contract";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { demoItem, manyDemoFiles } from "../../../.storybook/demo-items";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const samples = `${nest}/d/samples-${compactId(demoItem("resources/samples").id ?? "")}`;
// The main panel; the activity bar's list is a tab panel too.
const contents = () => document.getElementById("workspace-tabpanel")!;
const openSamples = async (settings?: SettingsStreamState) => {
  const router = renderNido(samples, settings);
  await screen.findByRole("heading", { name: "samples" }, firstPage);
  return router;
};

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Contents", firstPageTest, () => {
  it("opens an item from its card or its row", async () => {
    const router = await openSamples();
    fireEvent.click(await within(contents()).findByRole("link", { name: "sample.pdf" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "sample.pdf" })).toBeInTheDocument(),
    );

    router.history.back();
    await within(contents()).findByRole("link", { name: "notes.txt" });
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const row = within(contents()).getByRole("link", { name: "script.ts" }).closest("tr");
    if (!row) throw new Error("script.ts has no row.");
    fireEvent.click(within(row).getByRole("link", { name: "script.ts" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/f\/script-ts-\w{32}$/));
  });

  it("shows a Nido Page by its name, as the Explorer does, not its title", async () => {
    renderNido(`${nest}/d/resources-${compactId(demoItem("resources").id ?? "")}`);
    await screen.findByRole("heading", { name: "resources" }, firstPage);
    expect(
      await within(contents()).findByRole("link", { name: "manual-page" }, firstPage),
    ).toBeInTheDocument();
    expect(within(contents()).queryByRole("link", { name: "Manual Page" })).toBeNull();
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    fireEvent.click(await within(explorer).findByRole("button", { name: "resources contents" }));
    expect(
      await within(explorer).findByRole("button", { name: "manual-page" }),
    ).toBeInTheDocument();
    expect(
      within(explorer).getByRole("button", { name: "manual-page contents" }),
    ).toBeInTheDocument();
    expect(within(explorer).queryByRole("button", { name: "Manual Page" })).toBeNull();
  });

  it("heads the Nest's top folder with the Nest icon, and other folders with none", async () => {
    renderNido(nest);
    const top = await screen.findByRole("heading", { name: "Personal" }, firstPage);
    expect(top.querySelector("svg")?.getAttribute("class")).toMatch(/solar-home-/);
    cleanup();
    await openSamples();
    expect(screen.getByRole("heading", { name: "samples" }).querySelector("svg")).toBeNull();
  });

  it("draws only the rows on screen of a folder with 5,000 items", async () => {
    const listing = demoAnswers.listings.shown["resources/samples"];
    server.use(
      http.get("/v1/nests/:nestId/items", () =>
        HttpResponse.json<ItemListing | undefined>(
          listing && { ...listing, items: manyDemoFiles(5000) },
        ),
      ),
    );
    await openSamples();
    await within(contents()).findByRole("link", { name: "note-0001.txt" });
    expect(within(contents()).getAllByRole("link").length).toBeLessThan(100);

    fireEvent.click(screen.getByRole("button", { name: "List" }));
    await waitFor(() => expect(within(contents()).getAllByRole("row").length).toBeGreaterThan(1));
    expect(within(contents()).getAllByRole("row").length).toBeLessThan(100);
  });

  describe("Layout", () => {
    const samplesId = demoItem("resources/samples").id ?? "";
    const withLayout = (
      layout: "grid" | "list",
      {
        folders = {},
        connection = "live",
      }: {
        folders?: Record<string, "grid" | "list">;
        connection?: SettingsStreamState["connection"];
      } = {},
    ): SettingsStreamState => ({
      connection,
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: {
          ...DEFAULT_SETTING_VALUES,
          "contents.layout": layout,
          "contents.folderLayouts": folders,
        },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    const pressed = (name: "Grid" | "List") => screen.getByRole("button", { name, pressed: true });
    /** The settings edits the page sends, answered as the API would. */
    const recordSaves = () => {
      const saves: unknown[] = [];
      server.use(
        http.patch("/v1/settings", async ({ request }) => {
          saves.push(await request.json());
          return HttpResponse.json({});
        }),
      );
      return saves;
    };
    const openTop = async (settings: SettingsStreamState) => {
      renderNido(nest, settings);
      await screen.findByRole("heading", { name: "Personal" }, firstPage);
    };

    it("saves List for this folder only, which keeps it after a reload while others follow the setting", async () => {
      const saves = recordSaves();
      await openSamples(withLayout("grid"));
      expect(pressed("Grid")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "List" }));
      expect(pressed("List")).toBeInTheDocument();
      await waitFor(() =>
        expect(saves).toEqual([{ folderLayout: { id: samplesId, layout: "list" }, client: "web" }]),
      );

      // A reload: the page starts again from the saved settings.
      const saved = { [samplesId]: "list" } as const;
      cleanup();
      await openSamples(withLayout("grid", { folders: saved }));
      expect(pressed("List")).toBeInTheDocument();
      // The loading page draws the list's table too, and the folder's own takes its place.
      await waitFor(() => expect(within(contents()).getByRole("table")).toBeInTheDocument());
      cleanup();
      await openTop(withLayout("grid", { folders: saved }));
      expect(pressed("Grid")).toBeInTheDocument();
    });

    it("saves the Nest's top folder under the Nest's ID", async () => {
      const saves = recordSaves();
      await openTop(withLayout("grid"));
      fireEvent.click(screen.getByRole("button", { name: "List" }));
      await waitFor(() =>
        expect(saves).toEqual([
          { folderLayout: { id: demoAnswers.nest.id, layout: "list" }, client: "web" },
        ]),
      );
    });

    it("follows a changed setting, except in folders with their own layout", async () => {
      const router = await openSamples(withLayout("grid"));
      router.setSettings(withLayout("list"));
      expect(await within(contents()).findByRole("table")).toBeInTheDocument();
      expect(pressed("List")).toBeInTheDocument();
      cleanup();
      const own = await openSamples(withLayout("list", { folders: { [samplesId]: "grid" } }));
      expect(pressed("Grid")).toBeInTheDocument();
      own.setSettings(withLayout("grid", { folders: { [samplesId]: "grid" } }));
      own.setSettings(withLayout("list", { folders: { [samplesId]: "grid" } }));
      expect(pressed("Grid")).toBeInTheDocument();
    });

    it("follows the setting again once its folders are reset", async () => {
      const router = await openSamples(withLayout("grid", { folders: { [samplesId]: "list" } }));
      expect(pressed("List")).toBeInTheDocument();
      router.setSettings(withLayout("grid"));
      await waitFor(() => expect(pressed("Grid")).toBeInTheDocument());
    });

    it("still switches the layout while settings can't be saved, without sending anything", async () => {
      const saves = recordSaves();
      await openSamples(withLayout("grid", { connection: "offline" }));
      fireEvent.click(screen.getByRole("button", { name: "List" }));
      expect(pressed("List")).toBeInTheDocument();
      expect(await within(contents()).findByRole("table")).toBeInTheDocument();
      expect(saves).toEqual([]);
    });
  });
});
