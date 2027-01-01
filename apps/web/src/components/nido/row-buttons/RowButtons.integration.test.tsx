import { compactId } from "@nido/core/addresses";
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;

/** Answers each create request with `answer` and keeps the bodies sent. */
function answerCreates(answer: () => Response): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
      bodies.push(await request.json());
      return answer();
    }),
  );
  return bodies;
}

const created = (path: string) => () => HttpResponse.json({ path }, { status: 201 });

/** Settings as Core's defaults, with `values` changed. */
const settings = (values: Partial<SettingsSnapshot["values"]>): SettingsStreamState => ({
  connection: "live",
  ready: true,
  snapshot: {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, ...values },
    sources: DEFAULT_SETTING_SOURCES,
    issues: [],
  },
});

const showContext = async (name: "Pages" | "Explorer" | "Projects") =>
  fireEvent.click(
    within(await screen.findByRole("tablist", { name: "Left panel views" })).getByRole("tab", {
      name,
    }),
  );

/** The sidebar list `name`, once its row `row` shows. */
async function list(name: "Pages" | "Explorer" | "Projects", row: string) {
  const nav = within(await screen.findByRole("navigation", { name }));
  await nav.findByRole("button", { name: row });
  return nav;
}

/** `menu`'s rows in order, a separator as "—" and a group heading in brackets. */
const rowsOf = (menu: HTMLElement) =>
  [...menu.querySelectorAll('[role="menuitem"], [role="separator"], [data-slot$="-label"]')].map(
    (row) =>
      row.getAttribute("role") === "separator"
        ? "—"
        : row.getAttribute("role") === "menuitem"
          ? row.textContent
          : `[${row.textContent}]`,
  );

/** Makes the media query `query` match. */
function matchMedia(query: string) {
  const own = window.matchMedia.bind(window);
  vi.stubGlobal("matchMedia", (asked: string) =>
    asked === query ? Object.defineProperty(own(asked), "matches", { value: true }) : own(asked),
  );
}

beforeEach(() => {
  stubElementSize();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("a sidebar row's buttons", () => {
  it("are ⋯ on every row, and + on rows that hold items, in Pages, the Explorer and Projects", async () => {
    renderNido(nest);
    const explorer = await list("Explorer", "inbox");
    fireEvent.click(explorer.getByRole("button", { name: "inbox contents" }));
    await explorer.findByRole("button", { name: "notes.log" });
    for (const name of ["inbox", "resources"]) {
      expect(explorer.getByRole("button", { name: `More actions for ${name}` })).toBeVisible();
      expect(explorer.getByRole("button", { name: `New page in ${name}` })).toBeVisible();
    }
    expect(explorer.getByRole("button", { name: "More actions for notes.log" })).toBeVisible();
    expect(explorer.queryByRole("button", { name: "New page in notes.log" })).toBeNull();

    await showContext("Pages");
    const pages = await list("Pages", "resources");
    for (const name of ["areas", "projects", "resources"]) {
      expect(pages.getByRole("button", { name: `More actions for ${name}` })).toBeVisible();
      expect(pages.getByRole("button", { name: `New page in ${name}` })).toBeVisible();
    }

    await showContext("Projects");
    const projects = await list("Projects", "General Project");
    expect(
      projects.getByRole("button", { name: "More actions for General Project" }),
    ).toBeVisible();
    expect(projects.getByRole("button", { name: "New page in General Project" })).toBeVisible();
  });

  it("fill with the foreground on hover in dark too, not the ghost button's accent", async () => {
    renderNido(nest);
    const explorer = await list("Explorer", "inbox");
    for (const name of ["New page in inbox", "More actions for inbox"]) {
      const classes = explorer.getByRole("button", { name }).classList;
      expect(classes).toContain("dark:hover:bg-foreground/8");
      expect(classes).not.toContain("dark:hover:bg-accent/50");
    }
  });

  it("aren't there on a phone or a touch screen, where a long press opens the row's menu", async () => {
    for (const query of ["(max-width: 639px)", "(pointer: coarse)"]) {
      matchMedia(query);
      renderNido(nest);
      const explorer = await list("Explorer", "inbox");
      expect(
        explorer.queryByRole("button", { name: /^(More actions for|New page in) / }),
      ).toBeNull();
      cleanup();
      vi.unstubAllGlobals();
    }
  });
});

describe("a row's ⋯", () => {
  it("opens the row’s right-click menu with Select first", async () => {
    renderNido(nest);
    const explorer = await list("Explorer", "inbox");
    const more = explorer.getByRole("button", { name: "More actions for inbox" });
    expect(more).toHaveAttribute("aria-haspopup", "menu");
    fireEvent.click(more);
    const menu = await screen.findByRole("menu", { name: "Actions for inbox" });
    expect(rowsOf(menu).slice(0, 6)).toEqual([
      "Select",
      "—",
      "Open in new tab",
      "Open in…",
      "—",
      "New page",
    ]);
  });
});

describe("a row's +", () => {
  it("makes a Page inside the row by default, opens it, and opens the row", async () => {
    const bodies = answerCreates(created("resources/manual-page/Untitled"));
    const router = renderNido(nest);
    await showContext("Pages");
    const pages = await list("Pages", "resources");
    fireEvent.click(pages.getByRole("button", { name: "resources contents" }));
    const arrow = await pages.findByRole("button", { name: "Manual Page contents" });
    expect(arrow).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(pages.getByRole("button", { name: "New page in Manual Page" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "page", folder: "resources/manual-page", folderSeen: "demo.0" },
      ]),
    );
    expect(arrow).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ path: "resources/manual-page/Untitled" }),
    );
  });

  it("makes a Page inside a Project in the Projects list", async () => {
    const bodies = answerCreates(created("projects/general-project/Untitled"));
    renderNido(nest);
    await showContext("Projects");
    const projects = await list("Projects", "General Project");
    fireEvent.click(projects.getByRole("button", { name: "New page in General Project" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "page", folder: "projects/general-project", folderSeen: "demo.0" },
      ]),
    );
  });

  it("does what the list's own setting says, and leaves the other lists alone", async () => {
    const bodies = answerCreates(created("unused"));
    renderNido(nest, settings({ "explorer.plusClick": "file" }));
    // The Explorer's choice: New file, in the name row inside the folder.
    const explorer = await list("Explorer", "inbox");
    fireEvent.click(explorer.getByRole("button", { name: "New file in inbox" }));
    const field = await explorer.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(explorer.queryByRole("textbox")).toBeNull());

    // Pages and Projects keep their own choice: New page.
    await showContext("Pages");
    const pages = await list("Pages", "resources");
    fireEvent.click(pages.getByRole("button", { name: "New page in resources" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ kind: "page", folder: "resources", folderSeen: "demo.0" }]),
    );
    await showContext("Projects");
    const projects = await list("Projects", "General Project");
    fireEvent.click(projects.getByRole("button", { name: "New page in General Project" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "page", folder: "resources", folderSeen: "demo.0" },
        { kind: "page", folder: "projects/general-project", folderSeen: "demo.0" },
      ]),
    );
  });

  it("names what its click makes in a tooltip while the pointer rests, then opens the menu instead", async () => {
    renderNido(nest);
    const explorer = await list("Explorer", "inbox");
    const plus = explorer.getByRole("button", { name: "New page in inbox" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const tooltip = () => screen.queryByRole("tooltip");
      const menu = () => screen.queryByRole("menu", { name: "New page in inbox" });
      fireEvent.pointerEnter(plus, { pointerType: "mouse" });
      fireEvent.mouseEnter(plus);
      fireEvent.pointerMove(plus, { pointerType: "mouse" });
      fireEvent.mouseMove(plus);
      // The tooltip comes first: at once here, where tests leave the app's tooltip delay out…
      await act(() => vi.advanceTimersByTimeAsync(50));
      expect(tooltip()).toHaveTextContent("New page");
      expect(menu()).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(700));
      expect(tooltip()).toHaveTextContent("New page");
      expect(menu()).toBeNull();
      // …then, 800 ms in, the menu, and the tooltip goes.
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(menu()).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(400));
      expect(tooltip()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the + menu with Down Arrow or Space and lets you choose New folder", async () => {
    const bodies = answerCreates(created("unused"));
    renderNido(nest);
    const explorer = await list("Explorer", "inbox");
    const plus = explorer.getByRole("button", { name: "New page in inbox" });
    expect(plus).toHaveAttribute("aria-haspopup", "menu");

    for (const key of ["ArrowDown", " "]) {
      fireEvent.keyDown(plus, { key });
      const menu = await screen.findByRole("menu", { name: "New page in inbox" });
      expect(rowsOf(menu)).toEqual([
        "[Create]",
        "New page",
        "New collection",
        "New folder",
        "New file",
        ...(rowsOf(menu).includes("New project") ? ["New project"] : []),
        "—",
        "[Upload]",
        "Upload files",
        "Upload folder",
      ]);
      expect(within(menu).getByRole("group", { name: "Create" })).toBeInTheDocument();
      expect(within(menu).getByRole("group", { name: "Upload" })).toBeInTheDocument();
      expect(bodies).toEqual([]);
      fireEvent.keyDown(menu, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    }

    // A row picked from the menu does that instead, inside the row.
    fireEvent.keyDown(plus, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu", { name: "New page in inbox" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "New folder" }));
    expect(await explorer.findByRole("textbox", { name: "Name" })).toBeInTheDocument();
    expect(bodies).toEqual([]);
  });

  it("shows why in a toast when the Page can't be made", async () => {
    answerCreates(() =>
      HttpResponse.json(
        {
          error: {
            code: "folder-not-found",
            message: "Unable to create: the folder `resources` doesn't exist",
          },
        },
        { status: 400 },
      ),
    );
    renderNido(nest);
    await showContext("Pages");
    const pages = await list("Pages", "resources");
    fireEvent.click(pages.getByRole("button", { name: "New page in resources" }));
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder resources doesn't exist.",
    );
  });

  it("passes a right-click to the row's menu, as the row's other buttons do", async () => {
    renderNido(nest);
    await showContext("Pages");
    const pages = await list("Pages", "resources");
    fireEvent.contextMenu(pages.getByRole("button", { name: "New page in resources" }));
    expect(await screen.findByRole("menu", { name: "Actions for resources" })).toBeInTheDocument();
  });
});
