import { compactId } from "@nido/core/addresses";
import type { ApiErrorBody } from "@nido/core/content-contract";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contentKeys } from "@/api/content-queries";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";

/** The tabs in the tabs row, without the activity bar's contexts. */
const openTabs = () =>
  screen
    .queryAllByRole("tab")
    .filter((tab) => tab.closest("[role=tablist]")?.getAttribute("aria-label") === "Open tabs");

// pdf.js can't run under happy-dom, so the PDF reader finds it can't load (its own tests stand in
// a fake pdf.js).
vi.mock("@/components/nido/preview/pdf-reader", () => ({
  loadPdfJs: () => Promise.reject(new Error("No pdf.js here")),
  PDF_ASSET_URLS: {},
}));

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;

function idOf(path: string) {
  const id = demoAnswers.byPath[path]?.id;
  if (!id) throw new Error(`No ID for ${path}.`);
  return compactId(id);
}

/** The Not found page's own content, apart from the toolbar's buttons of the same names. */
function notFoundPage(): HTMLElement {
  return screen.getByRole("heading", { name: "Not found" }).parentElement!;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("starting addresses", () => {
  // `/n/` is where the installed app starts, so it opens the same Nest as `/`.
  it.each(["/", "/n/", "/n"])(
    "opens the first Nest at %s, replacing the address",
    async (start) => {
      const router = renderNido(start);
      await waitFor(() => expect(router.state.location.pathname).toBe(nest), firstPage);
      expect(router.history.length).toBe(1);
    },
  );
});

/** Limit queries to the main panel because side panels have their own Maximize buttons. */
const mainPanel = () => within(document.querySelector<HTMLElement>('section[data-panel="main"]')!);

/** Opens the sample PDF, maximizes the main panel, then opens `address` in it. */
async function openMaximized(address: string) {
  const router = renderNido(`${nest}/f/sample-pdf-${idOf("resources/samples/sample.pdf")}`);
  await waitFor(
    () => expect(screen.getByRole("heading", { name: "sample.pdf" })).toBeInTheDocument(),
    firstPage,
  );
  fireEvent.click(await mainPanel().findByRole("button", { name: "Maximize" }));
  expect(screen.queryByRole("button", { name: "Close left panel" })).toBeNull();
  void router.navigate({ href: address });
}

async function restoreWithTheButton() {
  const restore = mainPanel().getByRole("button", { name: "Maximize", pressed: true });
  restore.focus();
  fireEvent.click(restore);
  expect(await screen.findByRole("button", { name: "Close left panel" })).toBeInTheDocument();
  // Removing the Restore button should leave focus on the page.
  expect(mainPanel().queryByRole("button", { name: "Maximize" })).toBeNull();
  expect(document.activeElement).not.toBe(document.body);
}

describe("restoring the main panel", () => {
  it(
    "shows Restore on the “Not found” page",
    async () => {
      await openMaximized(`${nest}/f/sample-pdf`);
      expect(await screen.findByRole("heading", { name: "Not found" })).toBeInTheDocument();
      await restoreWithTheButton();
    },
    firstPageTest.timeout,
  );

  it(
    "shows Restore when an item fails to load",
    async () => {
      const failing = "01900000-0000-7000-8000-00000000fffd";
      server.use(
        http.get(`/v1/items/${failing}`, () =>
          HttpResponse.json<ApiErrorBody>({ error: { code: "internal" } }, { status: 500 }),
        ),
      );
      await openMaximized(`${nest}/f/broken-txt-${compactId(failing)}`);
      expect(await screen.findByText("The item couldn't be loaded.")).toBeInTheDocument();
      await restoreWithTheButton();
    },
    firstPageTest.timeout,
  );
});

it(
  "shows how to update old ID records on the page and in the sidebar",
  async () => {
    const message = "The records use an old format. Run `nido catalog refresh`.";
    const refuse = () =>
      HttpResponse.json<ApiErrorBody>(
        { error: { code: "old-id-records", message } },
        { status: 409 },
      );
    server.use(
      http.get("/v1/nests/:nestId/items", refuse),
      http.get("/v1/nests/:nestId/projects", refuse),
    );
    renderNido(nest);
    await waitFor(
      () => expect(screen.getAllByText("nido catalog refresh").length).toBeGreaterThan(1),
      firstPage,
    );
    expect(mainPanel().getByRole("alert")).toHaveTextContent(message.replaceAll("`", ""));
    expect(screen.queryByText(/changed while/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  },
  firstPageTest.timeout,
);

describe("item addresses", () => {
  it("opens an item by its ID alone and corrects the rest of the address in place", async () => {
    const router = renderNido(
      `/n/Old-name-${compactId(demoAnswers.nest.id)}/f/x-${idOf("resources/samples/sample.pdf")}#top`,
    );
    // Find and assert together because the loaded heading replaces the placeholder node.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "sample.pdf" })).toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `${nest}/f/sample-pdf-${idOf("resources/samples/sample.pdf")}`,
      ),
    );
    expect(router.state.location.hash).toBe("top");
    // Corrected in place: there's nothing to go back to.
    expect(router.history.length).toBe(1);
  });

  it("says Not found for an address without an ID", async () => {
    renderNido(`${nest}/f/sample-pdf`);
    expect(await screen.findByRole("heading", { name: "Not found" })).toBeInTheDocument();
  });

  it("offers the nearest folder that still exists for an item that is gone", async () => {
    const gone = "01900000-0000-7000-8000-00000000ffff";
    server.use(
      http.get(`/v1/items/${gone}`, () =>
        HttpResponse.json<ApiErrorBody>(
          {
            error: {
              code: "item-not-found",
              nestId: demoAnswers.nest.id,
              lastKnownPath: "resources/samples/gone.txt",
              nearestExistingParent: "resources/samples",
            },
          },
          { status: 404 },
        ),
      ),
    );
    const router = renderNido(`${nest}/f/gone-txt-${compactId(gone)}`);
    expect(await screen.findByRole("heading", { name: "Not found" })).toBeInTheDocument();
    expect(screen.getByText("Personal / resources / samples").tagName).toBe("CODE");
    // Opened from an old link, there is no page to go back to: the folder is the main action.
    expect(within(notFoundPage()).queryByRole("button", { name: "Go back" })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Open parent folder" }));
    expect(await screen.findByRole("heading", { name: "samples" })).toBeInTheDocument();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`${nest}/d/samples-${idOf("resources/samples")}`),
    );
  });

  it("offers Go back, and names the nearest folder when the one it was in is gone too", async () => {
    const gone = "01900000-0000-7000-8000-00000000fffe";
    server.use(
      http.get(`/v1/items/${gone}`, () =>
        HttpResponse.json<ApiErrorBody>(
          {
            error: {
              code: "item-not-found",
              nestId: demoAnswers.nest.id,
              lastKnownPath: "resources/old/gone.txt",
              nearestExistingParent: "resources",
            },
          },
          { status: 404 },
        ),
      ),
    );
    const pdf = `${nest}/f/sample-pdf-${idOf("resources/samples/sample.pdf")}`;
    const router = renderNido(pdf);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "sample.pdf" })).toBeInTheDocument(),
    );
    void router.navigate({ href: `${nest}/f/gone-txt-${compactId(gone)}` });
    expect(await screen.findByRole("heading", { name: "Not found" })).toBeInTheDocument();
    expect(screen.getByText("Personal / resources / old").tagName).toBe("CODE");
    expect(
      within(notFoundPage()).getByRole("link", { name: "Open nearest folder" }),
    ).toBeInTheDocument();
    fireEvent.click(within(notFoundPage()).getByRole("button", { name: "Go back" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "sample.pdf" })).toBeInTheDocument(),
    );
    expect(router.state.location.pathname).toBe(pdf);
  });

  it("replaces the address when the mode changes", async () => {
    const page = `${nest}/p/general-project-${idOf("projects/general-project")}`;
    const router = renderNido(page);
    // A synthetic event still reaches an inert dropdown, so wait until a person could open it.
    const modes = () => screen.getByRole("combobox", { name: "Mode" });
    await waitFor(() => expect(modes().closest("[inert]")).toBeNull());
    const pick = (mode: string) => {
      // A click with no pointer, as the keyboard makes, opens the dropdown. The option is then
      // picked as a mouse picks it: pressed on, then clicked.
      fireEvent.click(modes());
      const item = within(document.body).getByRole("option", { name: mode });
      fireEvent.pointerDown(item);
      fireEvent.click(item, { detail: 1 });
    };
    pick("Source");
    await waitFor(() => expect(router.state.location.search).toEqual({ mode: "source" }));
    expect(router.history.length).toBe(1);
    // The default mode leaves `mode` out.
    pick("Page");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("ignores the old ?view= address", async () => {
    const page = `${nest}/p/general-project-${idOf("projects/general-project")}`;
    renderNido(`${page}?view=source`);
    expect(await screen.findByRole("combobox", { name: "Mode" })).toHaveTextContent("Page");
  });

  it("adds to the history when an item opens, so Back returns", async () => {
    stubElementSize();
    const router = renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    fireEvent.click(await within(explorer).findByRole("button", { name: "resources" }));
    expect(await screen.findByRole("heading", { name: "resources" })).toBeInTheDocument();
    expect(router.history.length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(await screen.findByRole("heading", { name: "Personal" })).toBeInTheDocument();
  });

  it("keeps each tab at its own page's address", async () => {
    stubElementSize();
    const router = renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    fireEvent.click(await within(explorer).findByRole("button", { name: "resources" }), {
      ctrlKey: true,
    });
    expect(
      await screen.findByRole("tab", { name: /resources/, selected: true }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Personal/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe(nest));
  });
});

describe("opening items in tabs", () => {
  const tabNames = () => openTabs().map((tab) => tab.textContent);

  async function explorerRow(name: string) {
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    return within(explorer).findByRole("button", { name });
  }

  it("opens an item in the current tab, as a browser does", async () => {
    stubElementSize();
    renderNido(nest);
    fireEvent.click(await explorerRow("resources"));
    expect(await screen.findByRole("heading", { name: "resources" })).toBeInTheDocument();
    await waitFor(() => expect(tabNames()).toEqual(["resources"]));
  });

  it("opens a new tab on Ctrl+click, ⌘+click and a middle-click", async () => {
    stubElementSize();
    renderNido(nest);
    fireEvent.click(await explorerRow("resources"), { ctrlKey: true });
    await waitFor(() => expect(tabNames()).toEqual(["Personal", "resources"]));
    fireEvent.click(await explorerRow("areas"), { metaKey: true });
    await waitFor(() => expect(tabNames()).toEqual(["Personal", "resources", "areas"]));
    fireEvent(
      await explorerRow("inbox"),
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
    await waitFor(() => expect(tabNames()).toEqual(["Personal", "resources", "areas", "inbox"]));
  });

  it("opens a new tab from the right-click menu", async () => {
    stubElementSize();
    renderNido(nest);
    fireEvent.contextMenu(await explorerRow("resources"), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open in new tab" }));
    await waitFor(() => expect(tabNames()).toEqual(["Personal", "resources"]));
  });

  it("opens the right-click menu from a row's padding too", async () => {
    stubElementSize();
    renderNido(nest);
    // The row around the button: its indent and arrow pass the right-click to the button.
    const row = (await explorerRow("resources")).parentElement!;
    fireEvent.contextMenu(row, { clientX: 4, clientY: 10 });
    expect(await screen.findByRole("menu", { name: "Actions for resources" })).toBeDefined();
  });

  it("opens the right-click menu from a folder's arrow", async () => {
    stubElementSize();
    renderNido(nest);
    const arrow = (await explorerRow("resources")).parentElement!.querySelector(
      "[data-entry-arrow]",
    )!;
    fireEvent.contextMenu(arrow, { clientX: 4, clientY: 10 });
    expect(await screen.findByRole("menu", { name: "Actions for resources" })).toBeDefined();
  });

  it("goes to an item's own tab when it already has one", async () => {
    stubElementSize();
    renderNido(nest);
    fireEvent.click(await explorerRow("resources"), { ctrlKey: true });
    await waitFor(() => expect(tabNames()).toEqual(["Personal", "resources"]));
    fireEvent.click(screen.getByRole("tab", { name: /Personal/ }));
    expect(await screen.findByRole("tab", { name: /Personal/, selected: true })).toBeDefined();
    fireEvent.click(await explorerRow("resources"));
    expect(await screen.findByRole("tab", { name: /resources/, selected: true })).toBeDefined();
    expect(tabNames()).toEqual(["Personal", "resources"]);
  });

  it("opens every item in a new tab with editor.openInNewTab on", async () => {
    stubElementSize();
    renderNido(nest, {
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "editor.openInNewTab": true },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    fireEvent.click(await explorerRow("resources"));
    await waitFor(() => expect(tabNames()).toEqual(["Personal", "resources"]));
  });
});

describe("the empty panel", firstPageTest, () => {
  const tabNames = () => openTabs().map((tab) => tab.textContent);
  const folderTab = (path: string, usedAt: number) => ({
    key: demoAnswers.byPath[path]!.id,
    label: path,
    kind: "container",
    path,
    href: `${nest}/d/${path}-${idOf(path)}`,
    usedAt,
  });

  it("shows at its address while no tab is open, with its title focused", async () => {
    renderNido(`${nest}/no-tabs`);
    const title = await screen.findByRole("heading", { name: "No open tabs" }, firstPage);
    expect(title).toHaveFocus();
    expect(screen.getByText("Open an item from the sidebar.")).toBeInTheDocument();
    expect(tabNames()).toEqual([]);
  });

  it("shows the tab used last in its place while tabs are open, replacing the address", async () => {
    // areas is last in the row, so only the time picks resources.
    localStorage.setItem(
      `nido.tabs.${demoAnswers.nest.id}`,
      JSON.stringify([folderTab("resources", 2), folderTab("areas", 1)]),
    );
    const router = renderNido(`${nest}/no-tabs`);
    expect(
      await screen.findByRole("heading", { name: "resources" }, firstPage),
    ).toBeInTheDocument();
    expect(router.state.location.href).toBe(folderTab("resources", 2).href);
    expect(router.history.length).toBe(1);
    expect(screen.queryByRole("heading", { name: "No open tabs" })).toBeNull();
    expect(tabNames()).toEqual(["resources", "areas"]);
  });

  it("shows after the last tab closes, and the first item opened from it takes its step", async () => {
    stubElementSize();
    const router = renderNido(nest);
    const personal = await screen.findByRole("tab", { name: "Personal" }, firstPage);
    fireEvent.keyDown(personal, { key: "Delete" });
    expect(await screen.findByRole("heading", { name: "No open tabs" })).toHaveFocus();
    expect(router.state.location.pathname).toBe(`${nest}/no-tabs`);
    expect(tabNames()).toEqual([]);
    expect(screen.getByText("Closed “Personal”")).toHaveAttribute("role", "status");

    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    fireEvent.click(await within(explorer).findByRole("button", { name: "resources" }));
    expect(await screen.findByRole("heading", { name: "resources" })).toBeInTheDocument();
    await waitFor(() => expect(tabNames()).toEqual(["resources"]));
    // The panel's step was replaced, so Back doesn't return to it.
    expect(router.history.length).toBe(1);
  });

  it("opens the open Nest's top folder from Open Nest, in the panel's step", async () => {
    const router = renderNido(`${nest}/no-tabs`);
    fireEvent.click(await screen.findByRole("button", { name: "Open Nest" }, firstPage));
    const current = await screen.findByRole("menuitem", { name: "Personal" });
    expect(current).toHaveAttribute("aria-current", "page");
    fireEvent.click(current);
    expect(await screen.findByRole("heading", { name: "Personal" })).toBeInTheDocument();
    await waitFor(() => expect(tabNames()).toEqual(["Personal"]));
    expect(router.history.length).toBe(1);
  });
});

/** The statuses that say the page is loading. */
const loadingStatuses = () =>
  screen.queryAllByRole("status").filter((status) => status.textContent?.startsWith("Loading"));

/** Waits for the page's one loading status, once its placeholders show, and gives its text. */
async function loadingStatus(): Promise<string | null> {
  await waitFor(() => expect(loadingStatuses()).toHaveLength(1));
  return loadingStatuses()[0]!.textContent;
}

/** The mode a page still loading is drawn in, from its placeholders' shapes. */
function loadingShape(): string {
  if (document.querySelector(".nido-source-viewer")) return "source";
  if (document.querySelector("article .nido-markdown")) return "page";
  if (screen.queryByRole("group", { name: "Contents layout" })) return "contents";
  return "preview";
}

describe("the loading page", () => {
  /** Holds every answer `url` would get, so the page keeps loading. */
  const hold = (url: string) =>
    server.use(
      http.get(url, async () => {
        await delay("infinite");
        return HttpResponse.json({});
      }),
    );

  it("shows the real bar and the address's mode while the item loads", async () => {
    hold("/v1/items/:id");
    renderNido(`${nest}/p/general-project-${idOf("projects/general-project")}`);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Personal" })).toBeInTheDocument();
    // The actions show as they will, but can't be reached until the item is in.
    const favorite = document.querySelector('[aria-label="Favorite"]');
    expect(favorite?.closest("[inert]")).not.toBeNull();
    expect(document.querySelector('[aria-label="Mode"]')).toHaveTextContent("Page");
    // A Page has no title above it, not even a placeholder: its name is in the breadcrumb.
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(document.querySelector(".nido-page-title")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await loadingStatus()).toBe("Loading page");
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("names the item and its folders from its open tab while it loads", async () => {
    const path = "resources/samples/script.ts";
    const id = demoAnswers.byPath[path]!.id!;
    localStorage.setItem(
      `nido.tabs.${demoAnswers.nest.id}`,
      JSON.stringify([{ key: id, label: "script.ts", kind: "file", path, href: "/elsewhere" }]),
    );
    hold("/v1/items/:id");
    renderNido(`${nest}/f/script-ts-${idOf(path)}`);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "resources" })).toBeInTheDocument();
    expect(within(crumbs).getByRole("link", { name: "samples" })).toBeInTheDocument();
    expect(within(crumbs).getByText("script.ts")).toHaveAttribute("aria-current", "page");
    expect(await loadingStatus()).toBe("Loading “script.ts”");
  });

  it("says the Nest's name for its top folder", async () => {
    hold("/v1/nests/:nestId/items");
    renderNido(nest);
    expect(await loadingStatus()).toBe("Loading “Personal”");
    expect(loadingShape()).toBe("contents");
  });

  it("draws Contents as cards or rows, from the folder's own layout, else the Layout setting", async () => {
    const samples = idOf("resources/samples");
    const withLayouts = (
      layout: "grid" | "list",
      folders: Record<string, "grid" | "list"> = {},
    ) => ({
      connection: "live" as const,
      ready: true,
      snapshot: {
        status: "ok" as const,
        revision: "0".repeat(64),
        client: "web" as const,
        values: {
          ...DEFAULT_SETTING_VALUES,
          "contents.layout": layout,
          "contents.folderLayouts": folders,
        },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    /** The loading Contents is drawn as `layout`: rows in the list's table, else cards. */
    const drawnAs = (layout: "grid" | "list") =>
      waitFor(() => {
        const name = layout === "grid" ? "Grid" : "List";
        expect(screen.getByRole("button", { name, pressed: true })).toBeInTheDocument();
        expect(screen.queryByRole("table") !== null).toBe(layout === "list");
      });
    hold("/v1/items/:id");
    const folder = `${nest}/d/samples-${samples}`;
    renderNido(folder, withLayouts("grid"));
    await drawnAs("grid");
    cleanup();
    renderNido(folder, withLayouts("list"));
    await drawnAs("list");
    cleanup();
    const fullId = demoAnswers.byPath["resources/samples"]?.id ?? "";
    renderNido(folder, withLayouts("grid", { [fullId]: "list" }));
    await drawnAs("list");
  });

  it.each([
    ["a folder", () => `${nest}/d/samples-${idOf("resources/samples")}`, "contents"],
    ["a Page", () => `${nest}/p/general-project-${idOf("projects/general-project")}`, "page"],
    [
      "a Page in Source mode",
      () => `${nest}/p/general-project-${idOf("projects/general-project")}?mode=source`,
      "source",
    ],
    [
      "a Page in Contents mode",
      () => `${nest}/p/general-project-${idOf("projects/general-project")}?mode=contents`,
      "contents",
    ],
    ["a file", () => `${nest}/f/sample-png-${idOf("resources/samples/sample.png")}`, "preview"],
    [
      "a file in Source mode",
      () => `${nest}/f/script-ts-${idOf("resources/samples/script.ts")}?mode=source`,
      "source",
    ],
    // A mode the address's kind can't offer gives way to the kind's first, as the item will.
    [
      "a folder with ?mode=page",
      () => `${nest}/d/samples-${idOf("resources/samples")}?mode=page`,
      "contents",
    ],
    [
      "a Page with ?mode=preview",
      () => `${nest}/p/general-project-${idOf("projects/general-project")}?mode=preview`,
      "page",
    ],
    [
      "a file with ?mode=contents",
      () => `${nest}/f/sample-png-${idOf("resources/samples/sample.png")}?mode=contents`,
      "preview",
    ],
  ])("takes its shape from the address for %s", async (_, address, shape) => {
    hold("/v1/items/:id");
    renderNido(address());
    await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(loadingShape()).toBe(shape);
  });

  it("says what the address's kind is while the name isn't known", async () => {
    hold("/v1/items/:id");
    renderNido(`${nest}/d/samples-${idOf("resources/samples")}`);
    expect(await loadingStatus()).toBe("Loading folder");
  });

  it("keeps one status, and the Page's title above it, through its document loading", async () => {
    hold("/v1/nests/:nestId/items/document");
    renderNido(`${nest}/p/general-project-${idOf("projects/general-project")}`);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(await within(crumbs).findByText("General Project")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(await loadingStatus()).toBe("Loading “General Project”");
    expect(screen.getByRole("heading", { level: 1, name: "General Project" })).toHaveClass(
      "nido-page-title",
    );
  });

  it("guesses a text file's mode from its address's title", async () => {
    hold("/v1/items/:id");
    renderNido(`${nest}/f/notes-txt-${idOf("resources/samples/notes.txt")}`);
    await screen.findByRole("navigation", { name: "Breadcrumb" });
    // A file's first mode depends on its type: Core's rule on the title says Source, not Preview.
    expect(loadingShape()).toBe("source");
    // Text has Source alone, so there's no mode dropdown.
    expect(screen.queryByRole("combobox", { name: "Mode" })).toBeNull();
  });

  it("shows a code file opened from its folder's Contents in Source, by its name", async () => {
    stubElementSize();
    renderNido(`${nest}/d/samples-${idOf("resources/samples")}`);
    const card = await screen.findByRole("link", { name: "script.ts" });
    hold("/v1/items/:id");
    fireEvent.click(card);
    expect(await loadingStatus()).toBe("Loading “script.ts”");
    expect(loadingShape()).toBe("source");
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "samples" })).toBeInTheDocument();
  });

  it("draws as many placeholders as the folder's listing in memory holds", async () => {
    stubElementSize();
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    fireEvent.click(await within(explorer).findByRole("button", { name: "resources contents" }));
    await within(explorer).findByRole("button", { name: "samples" });
    hold("/v1/items/:id");
    fireEvent.click(await screen.findByRole("link", { name: "resources" }));
    expect(await loadingStatus()).toBe("Loading “resources”");
    const cards = document.querySelectorAll('[aria-label="More actions"]');
    // The bar's More actions, and one per card.
    expect(cards).toHaveLength(demoAnswers.listings.shown["resources"]!.items.length + 1);
  });

  it("fills the window with placeholders when nothing tells how many", async () => {
    stubElementSize();
    hold("/v1/items/:id");
    renderNido(`${nest}/d/samples-${idOf("resources/samples")}`);
    await loadingStatus();
    // Rows of cards down to the window's bottom, and one more.
    const rows = Math.ceil(window.innerHeight / 96) + 1;
    expect(document.querySelectorAll('[aria-label="More actions"]').length).toBeGreaterThan(
      rows * 2,
    );
  });

  it("takes an item's own first mode once the path form has it", async () => {
    const path = "resources/samples/notes.txt";
    const before = demoAnswers.byPath[path];
    server.use(
      http.get("/v1/nests/:nestId/items/by-path", () => HttpResponse.json({ ...before, id: null })),
      http.post("/v1/nests/:nestId/items/identify", async () => {
        await delay("infinite");
        return HttpResponse.json({});
      }),
    );
    renderNido(`${nest}/open?path=${encodeURIComponent(path)}`);
    expect(await loadingStatus()).toBe("Loading “notes.txt”");
    // A text file's first mode is Source, where the address alone would say Preview.
    expect(loadingShape()).toBe("source");
  });

  it("empties its status once the page has loaded", async () => {
    server.use(
      http.get("/v1/nests/:nestId/items/document", async () => {
        await delay(400);
        return undefined;
      }),
    );
    renderNido(`${nest}/p/general-project-${idOf("projects/general-project")}`);
    await screen.findByText("Loading “General Project”");
    await waitFor(() => expect(loadingStatuses()).toHaveLength(0));
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });
});

describe("the loading placeholders' timing", () => {
  /** Placeholders on screen: not hidden while they wait to show. */
  const shownPlaceholders = () =>
    document.querySelectorAll(
      '[data-slot="skeleton"]:not(.invisible), [data-slot="text-skeleton"]:not(.invisible)',
    ).length;

  /**
   * Opens `link` from `folder`'s Contents, holding each route in `answers` until its time and
   * running each check at its time, in ms after the click.
   */
  async function openFrom(
    folder: string,
    link: string,
    answers: Record<string, number>,
    checks: [number, () => void][],
  ) {
    stubElementSize();
    renderNido(`${nest}/d/${folder.split("/").at(-1)}-${idOf(folder)}`);
    const card = await screen.findByRole("link", { name: link });
    const releases = Object.entries(answers).map(([route, time]) => {
      let release = () => {};
      const answer = new Promise<void>((resolve) => (release = resolve));
      server.use(
        http.get(route, async () => {
          await answer;
          return undefined;
        }),
      );
      return [time, release] as const;
    });
    vi.useFakeTimers();
    let now = 0;
    fireEvent.click(card);
    const steps = [...releases, ...checks].sort(([a], [b]) => a - b);
    for (const [time, step] of steps) {
      await act(() => vi.advanceTimersByTimeAsync(time - now));
      now = time;
      step();
    }
    await act(() => vi.advanceTimersByTimeAsync(400));
  }

  /**
   * Opens `sample.png`, answered at `answerAt` and drawn by the browser at `drawnAt`, checking
   * whether placeholders show at each time.
   */
  async function openImage(answerAt: number, checks: [number, boolean][], drawnAt = answerAt + 10) {
    // happy-dom doesn't load images, so the test says when the browser has drawn it.
    const drawn = () =>
      fireEvent.load(screen.getByRole("img", { name: "sample.png", hidden: true }));
    await openFrom("resources/samples", "sample.png", { "/v1/items/:id": answerAt }, [
      [drawnAt, drawn],
      ...checks.map(([time, shown]): [number, () => void] => [
        time,
        () => expect(shownPlaceholders() > 0, `at ${time} ms`).toBe(shown),
      ]),
    ]);
    expect(screen.getByRole("img", { name: "sample.png" })).toBeInTheDocument();
    expect(shownPlaceholders()).toBe(0);
  }

  afterEach(() => vi.useRealTimers());

  it("never shows placeholders for an answer within 200 ms", async () => {
    await openImage(150, [
      [100, false],
      [190, false],
      [210, false],
      [520, false],
    ]);
  });

  it("keeps placeholders shown at least 300 ms", async () => {
    await openImage(250, [
      [190, false],
      [210, true],
      [480, true],
      [520, false],
    ]);
  });

  it("never takes back what showed before the placeholders did", async () => {
    // The actions can be used once the item is in, and stay so.
    const usable = () =>
      document.querySelector('[aria-label="Favorite"]')?.closest("[inert]") === null;
    await openFrom(
      "projects",
      "general-project",
      { "/v1/items/:id": 100, "/v1/nests/:nestId/items/document": 250 },
      [
        [150, () => expect(usable()).toBe(true)],
        // The document's placeholders show and are held; the item stays in.
        [210, () => expect(usable()).toBe(true)],
        [210, () => expect(shownPlaceholders()).toBeGreaterThan(0)],
        [480, () => expect(usable()).toBe(true)],
      ],
    );
    expect(shownPlaceholders()).toBe(0);
  });

  it("shows a loading bar along a PDF's placeholder with it, until the PDF is shown", async () => {
    const loadingBar = () => document.querySelector('[data-slot="loading-bar"]');
    await openFrom("resources/samples", "sample.pdf", { "/v1/items/:id": 900 }, [
      [190, () => expect(loadingBar()).toBeNull()],
      [210, () => expect(shownPlaceholders()).toBeGreaterThan(0)],
      [210, () => expect(loadingBar()).not.toBeNull()],
    ]);
    // Without pdf.js, the reader shows the file card, which ends the loading too.
    expect(screen.getByText("Unable to show this PDF.")).toBeTruthy();
    expect(loadingBar()).toBeNull();
  });

  it("shows placeholders until a slower answer arrives", async () => {
    await openImage(900, [
      [190, false],
      [210, true],
      [880, true],
      [920, false],
    ]);
  });

  it("keeps placeholders until the browser has drawn the image", async () => {
    await openImage(
      250,
      [
        [210, true],
        [680, true],
        [720, false],
      ],
      700,
    );
  });
});

describe("the path form", () => {
  it("moves to the item's address in place, keeping its mode and its #…", async () => {
    const router = renderNido(`${nest}/open?path=resources%2Fsamples&mode=contents#goals`);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`${nest}/d/samples-${idOf("resources/samples")}`),
    );
    expect(router.state.location.search).toEqual({ mode: "contents" });
    expect(router.state.location.hash).toBe("goals");
    expect(router.history.length).toBe(1);
  });

  it("gives an item without an ID one first", async () => {
    const path = "resources/samples/notes.txt";
    const before = demoAnswers.byPath[path];
    server.use(
      http.get("/v1/nests/:nestId/items/by-path", () => HttpResponse.json({ ...before, id: null })),
    );
    const router = renderNido(`${nest}/open?path=${encodeURIComponent(path)}`);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`${nest}/f/notes-txt-${idOf(path)}`),
    );
  });

  // With a cached summary, the effect can request an ID as soon as the form mounts.
  // StrictMode runs that effect twice in development.
  it("requests the ID once in StrictMode when the item summary is cached", async () => {
    const path = "resources/samples/notes.txt";
    const before = demoAnswers.byPath[path];
    let asked = 0;
    server.use(
      http.post("/v1/nests/:nestId/items/identify", () => {
        asked++;
        return HttpResponse.json(demoAnswers.identified[path]);
      }),
    );
    configure({ reactStrictMode: true });
    try {
      const router = renderNido(nest);
      await screen.findByRole("navigation", { name: "Explorer" });
      router.queryClient.setQueryData(contentKeys.itemByPath(demoAnswers.nest.id, path), {
        ...before,
        id: null,
      });
      await act(() => router.navigate({ href: `${nest}/open?path=${encodeURIComponent(path)}` }));
      await waitFor(() =>
        expect(router.state.location.pathname).toBe(`${nest}/f/notes-txt-${idOf(path)}`),
      );
      expect(asked).toBe(1);
    } finally {
      configure({ reactStrictMode: false });
    }
  });

  it("opens what Nido can't give an ID, such as files inside .git, in place", async () => {
    const router = renderNido(`${nest}/open?path=code%2Fapp%2F.git%2FHEAD`);
    expect(await screen.findByRole("heading", { name: "HEAD" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`${nest}/open`);
  });

  it("starts again for a new path after one that has no ID", async () => {
    const path = "resources/samples/notes.txt";
    const before = demoAnswers.byPath[path];
    server.use(
      http.get("/v1/nests/:nestId/items/by-path", ({ request }) =>
        new URL(request.url).searchParams.get("path") === path
          ? HttpResponse.json({ ...before, id: null })
          : undefined,
      ),
    );
    const router = renderNido(`${nest}/open?path=code%2Fapp%2F.git%2FHEAD`);
    await screen.findByRole("heading", { name: "HEAD" });
    void router.navigate({ to: `${nest}/open`, search: { path } });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`${nest}/f/notes-txt-${idOf(path)}`),
    );
  });
});
