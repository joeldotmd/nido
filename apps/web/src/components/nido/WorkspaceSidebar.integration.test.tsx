import { compactId } from "@nido/core/addresses";
import type { NameSearchResult } from "@nido/core/content-contract";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoChatStreams, demoChatThreads } from "@/demo/chats-answers";
import { demoAnswers } from "@/demo/demo-answers";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { stubElementSize } from "@/test/element-size";
import { FakeEventSource } from "@/test/fake-event-source";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";
import type { ActivityContext } from "./workspace-types";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;

type Sent = {
  method: string;
  route: string;
  path: string | null;
  showHidden: boolean;
  pagesOnly: boolean;
};
let sent: Sent[] = [];
const record = ({ request }: { request: Request }) => {
  const url = new URL(request.url);
  sent.push({
    method: request.method,
    route: url.pathname,
    path: url.searchParams.get("path"),
    showHidden: url.searchParams.get("showHidden") === "true",
    pagesOnly: url.searchParams.get("pagesOnly") === "true",
  });
};
const listingPath = (request: Request) => {
  const url = new URL(request.url);
  return url.pathname.endsWith("/items") ? url.searchParams.get("path") : null;
};
const listingsSent = () =>
  sent.filter((request) => request.route.endsWith("/items")).map((request) => request.path);

const explorer = () => screen.findByRole("navigation", { name: "Explorer" });
const row = async (name: string) =>
  within(await explorer()).findByRole("button", { name: new RegExp(`^${name}$`) });

/**
 * The one alert that says `text`. Monaco, which earlier tests load, leaves empty alerts of its own
 * in the page, so a lookup by the role alone can find those too.
 */
const alertSaying = (text: string) =>
  waitFor(() => {
    const [alert, ...others] = screen
      .getAllByRole("alert")
      .filter((element) => element.textContent?.includes(text));
    expect(others).toHaveLength(0);
    if (!alert) throw new Error(`No alert says "${text}".`);
    return alert;
  });

beforeEach(() => {
  sent = [];
  server.events.on("request:start", record);
  stubElementSize();
});

afterEach(() => {
  server.events.removeListener("request:start", record);
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("the Explorer", () => {
  it("loads a folder's listing only when it's opened, and shows an arrow on every folder", async () => {
    renderNido(nest);
    await row("resources");
    for (const name of ["archive", "areas", "code", "inbox", "projects", "resources"]) {
      expect(screen.getByRole("button", { name: `${name} contents` })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    }
    expect(listingsSent()).toEqual(["."]);

    fireEvent.click(screen.getByRole("button", { name: "archive contents" }));
    expect(await screen.findByText("Nothing inside")).toBeInTheDocument();
    expect(listingsSent()).toEqual([".", "archive"]);
  });

  it("remembers open folders and dims Git-ignored items", async () => {
    localStorage.setItem(`nido.openFolders.${nestId}`, JSON.stringify(["code", "code/app"]));
    renderNido(nest);
    const ignored = await row("node_modules");
    expect(ignored.closest("[role=listitem]")).toHaveAttribute("data-hidden");
    expect((await row("README.md")).closest("[role=listitem]")).not.toHaveAttribute("data-hidden");
  });

  it("opens the folders above an item opened from a link, requesting them together", async () => {
    // Listing requests in the order they started and were answered.
    const events: string[] = [];
    const onStart = ({ request }: { request: Request }) =>
      events.push(`start ${listingPath(request)}`);
    const onAnswer = ({ request }: { request: Request }) =>
      events.push(`answer ${listingPath(request)}`);
    server.events.on("request:start", onStart);
    server.events.on("response:mocked", onAnswer);
    try {
      const pdf = demoAnswers.byPath["resources/samples/sample.pdf"];
      renderNido(`${nest}/f/sample-pdf-${compactId(pdf?.id ?? "")}`);
      await waitFor(async () =>
        expect(await row("sample.pdf")).toHaveAttribute("aria-current", "page"),
      );
      const firstAnswer = events.findIndex((event) => /^answer resources/.test(event));
      expect(events.slice(0, firstAnswer)).toEqual(
        expect.arrayContaining(["start resources", "start resources/samples"]),
      );
    } finally {
      server.events.removeListener("request:start", onStart);
      server.events.removeListener("response:mocked", onAnswer);
    }
  });
});

describe("opening an item from its row", () => {
  /** What went out after `click`, by route and path, up to the first answer to any of them. */
  const sentBeforeAnswers = async (click: () => void) => {
    const events: string[] = [];
    const name = (request: Request) => {
      const url = new URL(request.url);
      return `${url.pathname.replace(`/v1/nests/${nestId}`, "")} ${url.searchParams.get("path") ?? ""}`;
    };
    const onStart = ({ request }: { request: Request }) => events.push(`start ${name(request)}`);
    const onAnswer = ({ request }: { request: Request }) => events.push(`answer ${name(request)}`);
    server.events.on("request:start", onStart);
    server.events.on("response:mocked", onAnswer);
    try {
      click();
      await waitFor(() => expect(events.some((event) => event.startsWith("answer"))).toBe(true));
      return events.slice(
        0,
        events.findIndex((event) => event.startsWith("answer")),
      );
    } finally {
      server.events.removeListener("request:start", onStart);
      server.events.removeListener("response:mocked", onAnswer);
    }
  };

  it("starts its lookup and its content's read together, without waiting for its page", async () => {
    renderNido(nest);
    const resources = await row("resources");
    const folder = demoAnswers.byPath.resources;
    expect(await sentBeforeAnswers(() => fireEvent.click(resources))).toEqual(
      expect.arrayContaining([`start /v1/items/${folder?.id} `, "start /items resources"]),
    );
    expect(await screen.findByRole("heading", { name: "resources" })).toBeInTheDocument();

    const page = demoAnswers.byPath["resources/syntax-tour"];
    fireEvent.click(screen.getByRole("button", { name: "resources contents" }));
    const pageRow = await row("syntax-tour");
    expect(await sentBeforeAnswers(() => fireEvent.click(pageRow))).toEqual(
      expect.arrayContaining([
        `start /v1/items/${page?.id} `,
        "start /items/document resources/syntax-tour",
      ]),
    );
  });
});

describe("the Pages sidebar", () => {
  const pagesList = () => screen.findByRole("navigation", { name: "Pages" });
  const showPages = async () =>
    fireEvent.click(
      within(await screen.findByRole("tablist", { name: "Contexts" })).getByRole("tab", {
        name: "Pages",
      }),
    );

  it("shows the Nido Pages as a tree, loading a folder only when it opens", async () => {
    const router = renderNido(nest);
    await row("resources");
    await showPages();
    const pages = within(await pagesList());
    await pages.findByRole("button", { name: "resources" });
    // Only the folders with a Nido Page below; inbox holds only a plain Markdown file.
    expect(pages.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "areas",
      "projects",
      "resources",
    ]);
    const pagesOnly = () =>
      sent.filter((request) => request.route.endsWith("/items") && request.pagesOnly);
    expect(pagesOnly().map((request) => request.path)).toEqual(["."]);

    fireEvent.click(pages.getByRole("button", { name: "resources contents" }));
    // A Nido Page by its title, a folder by its name.
    fireEvent.click(await pages.findByRole("button", { name: "Manual Page" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/p\/manual-page-/));
    await waitFor(() =>
      expect(pages.getByRole("button", { name: "Manual Page" })).toHaveAttribute(
        "aria-current",
        "page",
      ),
    );
    expect(pagesOnly().map((request) => request.path)).toContain("resources");
    expect(pages.queryByRole("button", { name: "Broken Metadata contents" })).not.toBeNull();
  });

  it("opens the folders above an item as it opens", async () => {
    const page = demoAnswers.byPath["resources/manual-page"];
    renderNido(`${nest}/p/manual-page-${compactId(page?.id ?? "")}`);
    await screen.findByRole("tab", { name: "Manual Page", selected: true });
    await showPages();
    const pages = within(await pagesList());
    expect(await pages.findByRole("button", { name: "Manual Page" })).toBeInTheDocument();
    expect(pages.getByRole("button", { name: "resources contents" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("says Nothing inside under a Page with no Pages inside", async () => {
    renderNido(`${nest}/pages`);
    await showPages();
    const pages = within(await pagesList());
    fireEvent.click(await pages.findByRole("button", { name: "areas contents" }));
    fireEvent.click(await pages.findByRole("button", { name: "Health contents" }));
    expect(await pages.findByText("Nothing inside")).toBeInTheDocument();
  });

  it("keeps its own open folders, apart from the Explorer's", async () => {
    renderNido(nest);
    await row("resources");
    await showPages();
    fireEvent.click(
      await within(await pagesList()).findByRole("button", { name: "resources contents" }),
    );
    await within(await pagesList()).findByRole("button", { name: "Manual Page" });

    fireEvent.click(
      within(screen.getByRole("tablist", { name: "Contexts" })).getByRole("tab", {
        name: "Explorer",
      }),
    );
    expect(await screen.findByRole("button", { name: "resources contents" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await showPages();
    expect(
      await within(await pagesList()).findByRole("button", { name: "resources contents" }),
    ).toHaveAttribute("aria-expanded", "true");
  });
});

describe("the View hidden files peek", () => {
  const stored = () => localStorage.getItem("nido.showHidden");

  it("shows hidden items dimmed from the empty space's menu and Ctrl+H, saved by this browser only", async () => {
    renderNido(nest);
    await row("resources");
    expect(within(await explorer()).queryByRole("button", { name: ".archive" })).toBeNull();

    // No options button: View hidden files is in the right-click menu of the Explorer's empty space.
    expect(screen.queryByRole("button", { name: "Explorer options" })).toBeNull();
    fireEvent.contextMenu(await explorer());
    const peek = await screen.findByRole("menuitemcheckbox", { name: /View hidden files/ });
    expect(peek).toHaveAttribute("aria-checked", "false");
    fireEvent.click(peek);
    const revealed = await row(".archive");
    expect(revealed.closest("[role=listitem]")).toHaveAttribute("data-hidden");
    expect(stored()).toBe("true");
    expect(sent.some((request) => request.path === "." && request.showHidden)).toBe(true);

    fireEvent.keyDown(window, { key: "h", ctrlKey: true });
    await waitFor(() =>
      expect(
        within(screen.getByRole("navigation", { name: "Explorer" })).queryByRole("button", {
          name: ".archive",
        }),
      ).toBeNull(),
    );
    expect(stored()).toBe("false");
    expect(sent.filter((request) => request.method !== "GET")).toEqual([]);
  });

  it("uses ⌘⇧. on macOS and leaves typing alone", async () => {
    vi.spyOn(Navigator.prototype, "platform", "get").mockReturnValue("MacIntel");
    renderNido(nest);
    await row("resources");

    fireEvent.keyDown(window, { key: "h", ctrlKey: true });
    fireEvent.keyDown(window, { key: ">", code: "Period", metaKey: true, shiftKey: true });
    expect(await row(".archive")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const box = await screen.findByRole("textbox", { name: "Find by name" });
    fireEvent.keyDown(box, { key: ">", code: "Period", metaKey: true, shiftKey: true });
    expect(stored()).toBe("true");

    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull());
    fireEvent.keyDown(window, { key: ">", code: "Period", metaKey: true, shiftKey: true });
    expect(stored()).toBe("false");
  });
});

describe("the Search dialog", () => {
  it("lists matches with the folder each is in, and opens the one chosen in the tree", async () => {
    const router = renderNido(nest);
    fireEvent.click(await screen.findByRole("button", { name: "Search" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Find by name" }), {
      target: { value: "notes" },
    });
    const results = await screen.findByRole("list", { name: "Search results" });
    const notesTxt = within(results).getByRole("button", { name: /^notes\.txt/ });
    expect(within(notesTxt).getByText("resources/samples", { selector: "code" })).toBeVisible();

    fireEvent.click(notesTxt);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull());
    await waitFor(async () =>
      expect(await row("notes.txt")).toHaveAttribute("aria-current", "page"),
    );
    expect(router.state.location.pathname).toMatch(/\/f\/notes-txt-/);

    // The next Search starts empty.
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("textbox", { name: "Find by name" })).toHaveValue("");
    expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
  });

  it("says when nothing matches", async () => {
    server.use(
      http.get("/v1/nests/:nestId/items/search", () =>
        HttpResponse.json<NameSearchResult>({ items: [], truncated: false }),
      ),
    );
    renderNido(nest);
    fireEvent.click(await screen.findByRole("button", { name: "Search" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Find by name" }), {
      target: { value: "zzz" },
    });
    expect(await screen.findByText("No matches")).toBeInTheDocument();
  });
});

describe("the activity bar", () => {
  const context = (name: string) =>
    within(screen.getByRole("tablist", { name: "Contexts" })).getByRole("tab", { name });
  const mainHeading = (name: string) =>
    screen.findByRole("heading", { level: 1, name }, { timeout: 3000 });

  it("shows the chosen context's list and opens its home view in the main panel", async () => {
    const router = renderNido(nest);
    await row("resources");
    expect(context("Explorer")).toHaveAttribute("aria-selected", "true");

    fireEvent.click(context("Pages"));
    expect(context("Pages")).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("navigation", { name: "Pages" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Explorer" })).toBeNull();
    await waitFor(() => expect(router.state.location.pathname).toBe(`${nest}/pages`));
    await mainHeading("Pages");

    fireEvent.click(context("Projects"));
    expect(await screen.findByRole("navigation", { name: "Projects" })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe(`${nest}/projects`));
    await mainHeading("Projects");

    fireEvent.click(context("Explorer"));
    await row("resources");
    await waitFor(() => expect(router.state.location.pathname).toMatch(new RegExp(`^${nest}/?$`)));
    await mainHeading("Personal");
  });

  it("shows the Chats list on Chats, leaving the main panel as it was", async () => {
    const router = renderNido(nest);
    await row("resources");
    const shown = router.state.location.href;

    fireEvent.click(context("Chats"));
    expect(context("Chats")).toHaveAttribute("aria-selected", "true");
    const chats = within(await screen.findByRole("list", { name: "Chats" }));
    // The demo answers' chats, newest activity first, each its title, then its time.
    const rows = chats.getAllByRole("listitem");
    expect(rows).toHaveLength(demoChatThreads.threads.length);
    demoChatThreads.threads.forEach((chat, index) =>
      expect(rows[index]?.textContent).toMatch(new RegExp(`^${chat.title}\\S`)),
    );
    expect(screen.getByRole("textbox", { name: "Search chats" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New chat" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Explorer" })).toBeNull();
    // Chats has no view of its own in the main panel: only opening a chat changes it.
    expect(router.state.location.href).toBe(shown);
    await mainHeading("Personal");
  });

  describe("opening a chat", () => {
    beforeEach(() => {
      FakeEventSource.reset();
      vi.stubGlobal("EventSource", FakeEventSource);
    });
    afterEach(() => vi.unstubAllGlobals());

    const [chat = demoChatThreads.threads[0]!] = demoChatThreads.threads.filter(
      ({ title }) => title === "Say pong, please",
    );
    const chatRow = async () =>
      within(await screen.findByRole("list", { name: "Chats" })).getByRole("button", {
        name: new RegExp(`^${chat.title}`),
      });
    const openTabs = () =>
      within(screen.getByRole("tablist", { name: "Open tabs" }))
        .getAllByRole("tab")
        .map((tab) => tab.textContent);

    it("opens it in the current tab from its row, marked in the list, and plays its reply", async () => {
      const router = renderNido(nest);
      await row("resources");
      fireEvent.click(context("Chats"));
      fireEvent.click(await chatRow());

      await waitFor(() => expect(router.state.location.pathname).toBe(`${nest}/chats/${chat.id}`));
      await waitFor(() => expect(openTabs()).toEqual([chat.title]));
      expect(await chatRow()).toHaveAttribute("aria-current", "page");
      // The demo opens a chat at its start, and the stream continues from there.
      const stream = await waitFor(() => {
        const source = FakeEventSource.instances.find(({ url }) => url.includes("/chats/events"));
        expect(source).toBeDefined();
        return source!;
      });
      expect(decodeURIComponent(stream.url)).toContain(
        `/chats/events?threads=${chat.id}&after=${chat.id}:0`,
      );
      for (const event of demoChatStreams[chat.id] ?? []) act(() => stream.emit("chats", event));
      expect(await screen.findByText("pong")).toBeInTheDocument();
      expect(screen.getByText("Say pong, please", { selector: "p" })).toBeInTheDocument();
    });

    it("leaves the tab it came from alone when the chat can't load", async () => {
      const [missing] = demoChatThreads.threads.filter(({ id }) => id !== chat.id);
      server.use(
        http.get(`/v1/nests/:nestId/chats/threads/${missing!.id}`, () =>
          HttpResponse.json(
            { error: { code: "thread-not-found", message: "There's no chat with that ID." } },
            { status: 404 },
          ),
        ),
      );
      renderNido(nest);
      await row("resources");
      await waitFor(() => expect(openTabs()).toEqual(["Personal"]));
      fireEvent.click(context("Chats"));
      fireEvent.click(
        within(await screen.findByRole("list", { name: "Chats" })).getAllByRole("button", {
          name: new RegExp(`^${missing!.title}`),
        })[0]!,
      );
      expect(await screen.findByText(/Unable to load this chat/)).toBeInTheDocument();
      // The address shows an error, so the next chat opens in a tab of its own.
      fireEvent.click(await chatRow());
      await waitFor(() => expect(openTabs()).toEqual(["Personal", chat.title]));
    });

    it("opens it in a new tab from the row's menu", async () => {
      renderNido(nest);
      await row("resources");
      await waitFor(() => expect(openTabs()).toEqual(["Personal"]));
      fireEvent.click(context("Chats"));
      fireEvent.contextMenu(await chatRow());
      fireEvent.click(await screen.findByRole("menuitem", { name: "Open in new tab" }));
      await waitFor(() => expect(openTabs()).toEqual(["Personal", chat.title]));
    });
  });

  it("narrows the Chats list by title, says how many match, and keeps the search across contexts", async () => {
    renderNido(nest);
    await row("resources");
    fireEvent.click(context("Chats"));
    await screen.findByRole("list", { name: "Chats" });
    const search = screen.getByRole("textbox", { name: "Search chats" });

    fireEvent.change(search, { target: { value: "PERM" } });
    const chats = within(screen.getByRole("list", { name: "Chats" }));
    expect(chats.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("3 of 9 chats")).toHaveAttribute("role", "status");

    fireEvent.click(context("Explorer"));
    await row("resources");
    fireEvent.click(context("Chats"));
    expect(await screen.findByRole("textbox", { name: "Search chats" })).toHaveValue("PERM");

    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), {
      target: { value: "zebra" },
    });
    expect(await screen.findByText("No matches")).toBeInTheDocument();
    expect(screen.queryByText(/of 9 chats/)).toBeNull();
  });

  it("counts the seconds on a chat active under a minute ago", async () => {
    const [chat] = demoChatThreads.threads;
    const lastActivityAt = new Date(Date.now() - 10_000).toISOString();
    server.use(
      http.get("/v1/nests/:nestId/chats/threads", () =>
        HttpResponse.json({ threads: [{ ...chat, lastActivityAt }] }),
      ),
    );
    renderNido(nest);
    await row("resources");
    fireEvent.click(context("Chats"));
    const item = await within(await screen.findByRole("list", { name: "Chats" })).findByRole(
      "listitem",
    );
    const seconds = () => Number(/(\d+)s/.exec(item.textContent ?? "")?.[1]);
    const first = await waitFor(() => {
      expect(seconds()).toBeGreaterThanOrEqual(10);
      return seconds();
    });
    // Not once a minute: the next second shows.
    await waitFor(() => expect(seconds()).toBeGreaterThan(first), { timeout: 2500 });
    // It waits for the clock itself, so it gets more time than the default on a slow machine.
  }, 10_000);

  it("says when the Nest has no chats yet", async () => {
    server.use(
      http.get("/v1/nests/:nestId/chats/threads", () => HttpResponse.json({ threads: [] })),
    );
    renderNido(nest);
    await row("resources");
    fireEvent.click(context("Chats"));
    expect(await screen.findByText("No chats yet")).toBeInTheDocument();
  });

  it("says when Chats isn't running, in the API's words", async () => {
    server.use(
      http.get("/v1/nests/:nestId/chats/threads", () =>
        HttpResponse.json(
          { error: { code: "chats-not-running", message: "Chats isn't running." } },
          { status: 503 },
        ),
      ),
    );
    renderNido(nest);
    await row("resources");
    fireEvent.click(context("Chats"));
    const alert = await alertSaying("Chats isn't running.");
    expect(alert).not.toHaveTextContent("Unable to load");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("says why the Chats list can't load, with Try again", async () => {
    server.use(
      http.get("/v1/nests/:nestId/chats/threads", () =>
        // Refused, so it isn't tried again first.
        HttpResponse.json(
          { error: { code: "invalid-request", message: "Broken." } },
          { status: 400 },
        ),
      ),
    );
    renderNido(nest);
    await row("resources");
    fireEvent.click(context("Chats"));
    const alert = await alertSaying("Unable to load this list of chats.");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("leaves the main panel alone while a list is browsed, until an item opens", async () => {
    const router = renderNido(nest);
    await row("resources");
    fireEvent.click(context("Pages"));
    await waitFor(() => expect(router.state.location.pathname).toBe(`${nest}/pages`));

    // Back in the Explorer, its home view shows; opening folders in the tree changes nothing.
    fireEvent.click(context("Explorer"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(new RegExp(`^${nest}/?$`)));
    const shown = router.state.location.href;
    fireEvent.click(await screen.findByRole("button", { name: "resources contents" }));
    expect(await row("samples")).toBeInTheDocument();
    expect(router.state.location.href).toBe(shown);

    // Opening an item does change it, and choosing the context again brings its home view back.
    fireEvent.click(await row("samples"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/d\/samples-/));
    fireEvent.click(context("Explorer"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(new RegExp(`^${nest}/?$`)));
  });

  it("moves focus between contexts with the arrow keys, without choosing one", async () => {
    const router = renderNido(nest);
    await row("resources");
    act(() => context("Explorer").focus());
    fireEvent.keyDown(context("Explorer"), { key: "ArrowDown" });
    expect(context("Pages")).toHaveFocus();
    fireEvent.keyDown(context("Pages"), { key: "ArrowDown" });
    expect(context("Projects")).toHaveFocus();
    fireEvent.keyDown(context("Projects"), { key: "ArrowDown" });
    expect(context("Chats")).toHaveFocus();
    // Explorer, Pages, Projects, then Chats: the last wraps to the first.
    fireEvent.keyDown(context("Chats"), { key: "ArrowDown" });
    expect(context("Explorer")).toHaveFocus();
    fireEvent.keyDown(context("Explorer"), { key: "End" });
    expect(context("Chats")).toHaveFocus();
    fireEvent.keyDown(context("Chats"), { key: "Home" });
    expect(context("Explorer")).toHaveFocus();
    // Only a choice changes the list and the main panel; Enter and Space are a button's click.
    expect(context("Explorer")).toHaveAttribute("aria-selected", "true");
    expect(router.state.location.pathname).toMatch(new RegExp(`^${nest}/?$`));
  });

  describe("its order", () => {
    const withOrder = (order: ActivityContext[]): SettingsStreamState => ({
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "activityBar.order": order },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });
    const shownOrder = () =>
      within(screen.getByRole("tablist", { name: "Contexts" }))
        .getAllByRole("tab")
        .map((tab) => tab.getAttribute("aria-label"));

    it("follows the activityBar.order setting, with a context it leaves out last", async () => {
      renderNido(nest, withOrder(["projects"]));
      await row("resources");
      expect(shownOrder()).toEqual(["Projects", "Explorer", "Pages", "Chats"]);
      // The order doesn't change which context is chosen.
      expect(context("Explorer")).toHaveAttribute("aria-selected", "true");
    });

    it("moves Pages above Explorer with Alt+Up, saves the order and keeps it", async () => {
      const saves: unknown[] = [];
      server.use(
        http.patch("/v1/settings", async ({ request }) => {
          saves.push(await request.json());
          return HttpResponse.json({});
        }),
      );
      const router = renderNido(nest, withOrder(["explorer", "pages", "projects", "chats"]));
      await row("resources");
      act(() => context("Pages").focus());
      fireEvent.keyDown(context("Pages"), { key: "ArrowUp", altKey: true });
      expect(shownOrder()).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
      expect(context("Pages")).toHaveFocus();
      await waitFor(() =>
        expect(saves).toEqual([
          {
            set: { "activityBar.order": ["pages", "explorer", "projects", "chats"] },
            client: "web",
          },
        ]),
      );
      // Moving chooses nothing.
      expect(context("Explorer")).toHaveAttribute("aria-selected", "true");
      expect(router.state.location.pathname).toMatch(new RegExp(`^${nest}/?$`));

      // The settings stream brings the saved order back, and a new page starts with it.
      router.setSettings(withOrder(["pages", "explorer", "projects", "chats"]));
      expect(shownOrder()).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
      cleanup();
      renderNido(nest, withOrder(["pages", "explorer", "projects", "chats"]));
      await row("resources");
      expect(shownOrder()).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
    });
  });
});
