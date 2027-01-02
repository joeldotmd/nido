import type { NestChangeEvent } from "@nido/core/content-contract";
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { FakeEventSource } from "@/test/fake-event-source";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { markPosition } from "./answer-positions";
import { apiConnection } from "./api-connection";
import { collectionKeys } from "./collection-queries";
import { contentKeys } from "./content-queries";
import { DataSourceProvider } from "./data-source";
import { isStaleAfter, useNestChanges, useSettingsChanges } from "./nest-changes";
import { pageFieldKeys } from "./page-field-queries";
import { createNidoQueryClient } from "./query-client";

const nestId = "0192f0e0-0000-7000-8000-000000000001";

/** The keys `event` makes stale, out of `keys`. */
function staleKeys(event: NestChangeEvent, keys: Record<string, readonly unknown[]>) {
  return Object.entries(keys)
    .filter(([, key]) => isStaleAfter(nestId, event, key))
    .map(([name]) => name);
}

const keys = {
  listing: contentKeys.folder(nestId, "notes"),
  peekedListing: contentKeys.folder(nestId, "notes", { showHidden: true }),
  subfolder: contentKeys.folder(nestId, "notes/old"),
  file: contentKeys.itemByPath(nestId, "notes/todo.md"),
  text: contentKeys.itemText(nestId, "notes/todo.md", false),
  pageText: contentKeys.itemText(nestId, "notes/plan/page.md", false),
  pageDocument: contentKeys.pageDocument(nestId, "notes/plan"),
  elsewhere: contentKeys.itemText(nestId, "inbox/todo.md", false),
  top: contentKeys.folder(nestId, "."),
  projects: contentKeys.projects(nestId),
  pages: contentKeys.pages(nestId),
  search: contentKeys.nameSearch(nestId, "todo"),
  trash: contentKeys.trash(nestId),
  details: contentKeys.details(nestId),
  byId: contentKeys.itemById("0192f0e0-0000-7000-8000-0000000000aa"),
  otherNest: contentKeys.folder("0192f0e0-0000-7000-8000-000000000002", "notes"),
  nests: contentKeys.nests(),
};

describe("what a change makes stale", () => {
  it("folder-changed: the folder's listings, what's directly inside it, the list it's in, and the Nest's lists", () => {
    expect(staleKeys({ type: "folder-changed", path: "notes" }, keys)).toEqual([
      "listing",
      "peekedListing",
      "subfolder",
      "file",
      "text",
      "pageDocument",
      "top",
      "projects",
      "pages",
      "search",
      "byId",
    ]);
  });

  it("any change but the catalog's: every Pages-only listing, as a Page deep below changes it", () => {
    const pagesOnly = {
      top: contentKeys.folder(nestId, ".", { pagesOnly: true }),
      elsewhere: contentKeys.folder(nestId, "inbox", { pagesOnly: true }),
    };
    const deep: NestChangeEvent = { type: "folder-changed", path: "notes/plan/ideas" };
    expect(staleKeys(deep, pagesOnly)).toEqual(["top", "elsewhere"]);
    expect(staleKeys({ type: "catalog-changed" }, pagesOnly)).toEqual([]);
  });

  it("folder-changed inside a Page folder: its page.md, its document and the list it's in", () => {
    // Its row there follows its page.md: its first view's icon, its role and its title.
    expect(staleKeys({ type: "folder-changed", path: "notes/plan" }, keys)).toEqual([
      "listing",
      "peekedListing",
      "pageText",
      "pageDocument",
      "projects",
      "pages",
      "search",
      "byId",
    ]);
  });

  it("item-changed: the item, its folder and the list its folder is in", () => {
    expect(staleKeys({ type: "item-changed", path: "notes/plan/page.md", id: null }, keys)).toEqual(
      [
        "listing",
        "peekedListing",
        "pageText",
        "pageDocument",
        "projects",
        "pages",
        "search",
        "byId",
      ],
    );
  });

  it("moved: both folders and what's directly inside them", () => {
    const moved: NestChangeEvent = {
      type: "moved",
      id: "0192f0e0-0000-7000-8000-0000000000aa",
      fromPath: "inbox/todo.md",
      path: "todo.md",
    };
    expect(staleKeys(moved, keys)).toEqual([
      "listing",
      "peekedListing",
      "elsewhere",
      "top",
      "projects",
      "pages",
      "search",
      "byId",
    ]);
  });

  it("moved folder: both folders and everything inside the one it left", () => {
    const moved: NestChangeEvent = {
      type: "moved",
      id: "0192f0e0-0000-7000-8000-0000000000bb",
      fromPath: "notes",
      path: "archive/notes",
    };
    expect(staleKeys(moved, keys)).toEqual([
      "listing",
      "peekedListing",
      "subfolder",
      "file",
      "text",
      "pageText",
      "pageDocument",
      "top",
      "projects",
      "pages",
      "search",
      "byId",
    ]);
  });

  it("deleted: its folder", () => {
    expect(staleKeys({ type: "deleted", path: "notes/todo.md", id: null }, keys)).toEqual([
      "listing",
      "peekedListing",
      "subfolder",
      "file",
      "text",
      "pageDocument",
      "top",
      "projects",
      "pages",
      "search",
      "byId",
    ]);
  });

  it("catalog-changed: names and IDs", () => {
    expect(staleKeys({ type: "catalog-changed" }, keys)).toEqual(["search", "byId"]);
  });

  it("trash-changed: the Trash list, reads from the trash, and a missing item by ID", () => {
    expect(staleKeys({ type: "trash-changed" }, keys)).toEqual(["trash"]);
    const fromEntry = [...contentKeys.trash(nestId), "0192f0e0-0000-7000-8000-0000000000bb"];
    expect(isStaleAfter(nestId, { type: "trash-changed" }, [...fromEntry, "document", "a"])).toBe(
      true,
    );
    expect(isStaleAfter(nestId, { type: "trash-changed" }, keys.byId, true)).toBe(true);
  });

  it("a missing item by ID: only a change that could bring it back", () => {
    const id = keys.byId[1];
    const stale = (event: NestChangeEvent) => isStaleAfter(nestId, event, keys.byId, true);
    expect(stale({ type: "folder-changed", path: "notes" })).toBe(true);
    expect(stale({ type: "catalog-changed" })).toBe(true);
    expect(stale({ type: "reset" })).toBe(true);
    expect(stale({ type: "item-changed", path: "notes/todo.md", id: null })).toBe(true);
    expect(stale({ type: "item-changed", path: "notes/todo.md", id: id as string })).toBe(true);
    expect(stale({ type: "moved", id: id as string, fromPath: "a", path: "b" })).toBe(true);
    const other = "0192f0e0-0000-7000-8000-0000000000bb";
    expect(stale({ type: "item-changed", path: "notes/todo.md", id: other })).toBe(false);
    expect(stale({ type: "deleted", path: "notes/todo.md", id: other })).toBe(false);
    expect(stale({ type: "moved", id: other, fromPath: "a", path: "b" })).toBe(false);
    // A found item is read again after any of them.
    expect(
      isStaleAfter(nestId, { type: "moved", id: other, fromPath: "a", path: "b" }, keys.byId),
    ).toBe(true);
  });

  it("a page's fields: a change to its file, or to its folder's Collection", () => {
    const fieldKeys = {
      folderPage: pageFieldKeys.fields(nestId, "notes/plan"),
      filePage: pageFieldKeys.fields(nestId, "notes/todo.md"),
    };
    // Its own page.md, and the Collection's page.md beside the file.
    expect(staleKeys({ type: "folder-changed", path: "notes/plan" }, fieldKeys)).toEqual([
      "folderPage",
    ]);
    expect(staleKeys({ type: "folder-changed", path: "notes" }, fieldKeys)).toEqual([
      "folderPage",
      "filePage",
    ]);
    expect(staleKeys({ type: "folder-changed", path: "notes/plan/old" }, fieldKeys)).toEqual([]);
    expect(staleKeys({ type: "folder-changed", path: "inbox" }, fieldKeys)).toEqual([]);
    expect(staleKeys({ type: "reset" }, fieldKeys)).toEqual(["folderPage", "filePage"]);
  });

  it("a Collection's view: its page.md, an item, or an item's own folder", () => {
    const view = collectionKeys.view(nestId, "notes", { view: "Board", today: "2027-01-14" });
    const stale = (event: NestChangeEvent) => isStaleAfter(nestId, event, view);
    expect(stale({ type: "folder-changed", path: "notes" })).toBe(true);
    expect(stale({ type: "item-changed", path: "notes/todo.md", id: null })).toBe(true);
    // A page folder item's page.md.
    expect(stale({ type: "folder-changed", path: "notes/plan" })).toBe(true);
    expect(stale({ type: "deleted", path: "notes/plan", id: null })).toBe(true);
    expect(stale({ type: "folder-changed", path: "notes/plan/old" })).toBe(false);
    expect(stale({ type: "folder-changed", path: "inbox" })).toBe(false);
    expect(stale({ type: "catalog-changed" })).toBe(false);
    expect(stale({ type: "reset" })).toBe(true);
  });

  it("an item's facts: a change to it or its Pages, and any change once it's elsewhere", () => {
    const facts = contentKeys.itemFacts(nestId, "notes");
    const elsewhere: NestChangeEvent = { type: "folder-changed", path: "inbox" };
    expect(isStaleAfter(nestId, { type: "folder-changed", path: "notes/plan" }, facts)).toBe(true);
    expect(isStaleAfter(nestId, elsewhere, facts)).toBe(false);
    expect(isStaleAfter(nestId, { type: "trash-changed" }, facts)).toBe(false);
    expect(isStaleAfter(nestId, elsewhere, facts, true)).toBe(true);
    expect(isStaleAfter(nestId, { type: "trash-changed" }, facts, true)).toBe(true);
  });

  it("reset: everything about the Nest", () => {
    expect(staleKeys({ type: "reset" }, keys)).toEqual(
      Object.keys(keys).filter((name) => name !== "otherNest" && name !== "nests"),
    );
  });
});

describe("useNestChanges", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("EventSource", FakeEventSource);
    queryClient = createNidoQueryClient();
  });

  /** Reads every answer in `keys`, as the page would after the stream opens. */
  function load() {
    for (const key of Object.values(keys)) queryClient.setQueryData(key, {});
  }

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    FakeEventSource.reset();
    vi.restoreAllMocks();
    apiConnection.report("live");
  });

  function follow(liveChanges = true) {
    return renderHook(() => useNestChanges(nestId), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <DataSourceProvider liveChanges={liveChanges} sealedHtml moves={false}>
            {children}
          </DataSourceProvider>
        </QueryClientProvider>
      ),
    });
  }

  /** Simulates the browser opening the connection and the API sending `start` at `position`. */
  async function start(position = "api:5") {
    await emit("open", "");
    await emit("start", { position });
  }

  const invalidated = () =>
    Object.entries(keys)
      .filter(([, key]) => queryClient.getQueryState(key)?.isInvalidated)
      .map(([name]) => name);

  /** Sends `data` down the open stream, then lets the invalidation run. */
  async function emit(type: string, data: unknown) {
    await act(async () => FakeEventSource.instances.at(-1)?.emit(type, data));
  }

  it("opens the Nest's change stream and marks what a change touches stale", async () => {
    follow();
    expect(FakeEventSource.instances.map((source) => source.url)).toEqual([
      `/v1/nests/${nestId}/events`,
    ]);
    load();
    await emit("change", { type: "catalog-changed" });
    expect(invalidated()).toEqual(["search", "byId"]);
  });

  it("reads again an answer whose first read was running when a change arrived", async () => {
    follow();
    const answers: Array<(value: string) => void> = [];
    const observer = new QueryObserver(queryClient, {
      queryKey: keys.search,
      queryFn: () => new Promise<string>((resolve) => answers.push(resolve)),
    });
    const unsubscribe = observer.subscribe(() => {});
    expect(answers).toHaveLength(1);

    await emit("change", { type: "catalog-changed" });
    expect(answers).toHaveLength(2);
    // The first read's answer, from before the change, is never shown.
    await act(async () => answers[0]?.("before"));
    expect(queryClient.getQueryData(keys.search)).toBeUndefined();
    await act(async () => answers[1]?.("after"));
    expect(queryClient.getQueryData(keys.search)).toBe("after");
    unsubscribe();
  });

  it("marks what changes arriving together touch stale, once", async () => {
    follow();
    load();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      FakeEventSource.instances[0]?.emit("change", { type: "folder-changed", path: "inbox" });
      FakeEventSource.instances[0]?.emit("change", { type: "folder-changed", path: "." });
    });
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidated()).toEqual([
      "listing",
      "peekedListing",
      "elsewhere",
      "top",
      "projects",
      "pages",
      "search",
      "byId",
    ]);
  });

  it("ignores events of the wrong shape", async () => {
    follow();
    load();
    await emit("change", "not json");
    await emit("change", { type: "moved", path: "x" });
    expect(invalidated()).toEqual([]);
  });

  it("reports the connection, and reloads nothing when the browser resumes the stream", async () => {
    follow();
    await start();
    load();
    act(() => FakeEventSource.instances[0]?.fail(0));
    expect(apiConnection.getState()).toBe("unreachable");
    await emit("open", "");
    expect(apiConnection.getState()).toBe("live");
    expect(invalidated()).toEqual([]);
  });

  it("reloads the whole Nest when the stream opens again after the browser gave up", async () => {
    vi.useFakeTimers();
    try {
      follow();
      load();
      act(() => FakeEventSource.instances[0]?.fail(2));
      act(() => vi.advanceTimersByTime(1_000));
      expect(FakeEventSource.instances).toHaveLength(2);
      await start();
      expect(invalidated()).toHaveLength(Object.keys(keys).length - 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets go of the stream while the tab is hidden, and reloads the Nest when it shows", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    follow();
    expect(FakeEventSource.instances).toEqual([]);

    visibility.mockReturnValue("visible");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await start();
    load();
    expect(invalidated()).toEqual([]);

    visibility.mockReturnValue("hidden");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(FakeEventSource.instances[0]?.readyState).toBe(2);
    visibility.mockReturnValue("visible");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(FakeEventSource.instances).toHaveLength(2);
    await start();
    expect(invalidated()).toHaveLength(Object.keys(keys).length - 2);
  });

  it("reloads the Nest when its first reads finished before the stream opened", async () => {
    // A page just loaded or reloaded: the API starts watching only as the stream opens, so a
    // change made in between would otherwise go unseen.
    follow();
    load();
    await start();
    expect(invalidated()).toHaveLength(Object.keys(keys).length - 2);
  });

  it("refreshes results with older or missing positions and results from another API process", async () => {
    follow();
    load();
    const read = (key: readonly unknown[], position: string | null) =>
      queryClient.setQueryData(key, markPosition({}, position));
    read(keys.details, null);
    read(keys.listing, "api:5");
    read(keys.projects, "api:12");
    read(keys.top, "api:4");
    read(keys.text, "another-api:9");
    await start("api:5");
    const kept = ["listing", "projects", "otherNest", "nests"];
    expect(invalidated()).toEqual(Object.keys(keys).filter((name) => !kept.includes(name)));
  });

  it("skips the refresh when all results except the Nest details have the starting position", async () => {
    follow();
    for (const [name, key] of Object.entries(keys)) {
      queryClient.setQueryData(key, markPosition({}, name === "details" ? null : "api:5"));
    }
    await start("api:5");
    expect(invalidated()).toEqual([]);
  });

  it.each([
    ["keeps", "api:5", 1],
    ["shows and then refreshes", "api:4", 2],
  ])("%s an answer still on its way at the start, stamped %s", async (_, position, reads) => {
    follow();
    const answers: Array<(value: object) => void> = [];
    const observer = new QueryObserver(queryClient, {
      queryKey: keys.listing,
      queryFn: () => new Promise<object>((resolve) => answers.push(resolve)),
    });
    const unsubscribe = observer.subscribe(() => {});
    await start("api:5");
    expect(answers).toHaveLength(1);

    await act(async () => answers[0]?.(markPosition({ read: 1 }, position)));
    expect(queryClient.getQueryData(keys.listing)).toEqual({ read: 1 });
    await vi.waitFor(() => expect(answers).toHaveLength(reads));
    // A refresh must not trigger a third read.
    await act(async () => answers[1]?.({ read: 2 }));
    expect(answers).toHaveLength(reads);
    unsubscribe();
  });

  it("updates the position even when the cache reuses the same object", async () => {
    follow();
    queryClient.setQueryData(keys.listing, markPosition({ items: [] }, "api:4"));
    const first = queryClient.getQueryData(keys.listing);
    queryClient.setQueryData(keys.listing, markPosition({ items: [] }, "api:5"));
    expect(queryClient.getQueryData(keys.listing)).toBe(first);
    await start("api:5");
    expect(invalidated()).toEqual([]);
  });

  it("reloads nothing on a first visit, when only the Nest's details have loaded", async () => {
    queryClient.setQueryData(keys.details, {});
    follow();
    await start();
    expect(invalidated()).toEqual([]);
  });

  it("reloads a Nest come back to over answers read earlier", async () => {
    load();
    follow();
    await start();
    expect(invalidated()).toHaveLength(Object.keys(keys).length - 2);
  });

  it("closes the stream when the Nest goes", () => {
    const { unmount } = follow();
    unmount();
    expect(FakeEventSource.instances[0]?.readyState).toBe(2);
  });

  it("opens nothing when the data source isn't live, as under /demo", () => {
    follow(false);
    expect(FakeEventSource.instances).toEqual([]);
  });
});

describe("useSettingsChanges", () => {
  const snapshot = (values: Partial<SettingsSnapshot["values"]> = {}): SettingsSnapshot => ({
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, ...values },
    sources: DEFAULT_SETTING_SOURCES,
    issues: [],
  });
  const live = (values?: Partial<SettingsSnapshot["values"]>): SettingsStreamState => ({
    connection: "live",
    snapshot: snapshot(values),
    ready: true,
  });

  function follow(initial: SettingsStreamState) {
    const queryClient = new QueryClient();
    for (const key of Object.values(keys)) queryClient.setQueryData(key, {});
    let state = initial;
    const { rerender } = renderHook(() => useSettingsChanges(nestId), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <SettingsContext.Provider value={state}>{children}</SettingsContext.Provider>
        </QueryClientProvider>
      ),
    });
    const invalidated = () =>
      Object.entries(keys)
        .filter(([, key]) => queryClient.getQueryState(key)?.isInvalidated)
        .map(([name]) => name);
    const settle = (next: SettingsStreamState) => {
      state = next;
      rerender();
    };
    return { invalidated, settle };
  }

  afterEach(cleanup);

  it("reloads the Nest's answers when a setting they follow changes", () => {
    const { invalidated, settle } = follow(live());
    expect(invalidated()).toEqual([]);
    settle(live({ "files.hideDotfiles": false }));
    expect(invalidated()).toEqual(staleKeys({ type: "reset" }, keys));
  });

  it.each([
    { "explorer.sortOrder": { by: "size", direction: "descending", folders: "mixed" } },
    { "pages.sortOrder": { by: "size", direction: "descending" } },
  ] as const)("reloads the Nest's answers when a sort order changes (%o)", (change) => {
    const { invalidated, settle } = follow(live());
    settle(live(change));
    expect(invalidated()).toEqual(staleKeys({ type: "reset" }, keys));
  });

  // The Page mode reads the limit from the settings snapshot on each render, not from an answer.
  it("reloads nothing when the Page limit changes", () => {
    const { invalidated, settle } = follow(live());
    settle(live({ "pages.warnAboveBlocks": 5 }));
    expect(invalidated()).toEqual([]);
  });

  it("reloads nothing for the first snapshot or a setting the answers don't follow", () => {
    const { invalidated, settle } = follow({
      connection: "connecting",
      snapshot: null,
      ready: false,
    });
    settle(live());
    settle(live({ "appearance.theme": "nido-dark" }));
    expect(invalidated()).toEqual([]);
  });

  it("compares the snapshot after the stream comes back with the last one seen", () => {
    const { invalidated, settle } = follow(live());
    settle({ connection: "offline", snapshot: null, ready: true });
    settle(live());
    expect(invalidated()).toEqual([]);
    settle({ connection: "offline", snapshot: null, ready: true });
    settle(live({ "files.hide": [] }));
    expect(invalidated()).toEqual(staleKeys({ type: "reset" }, keys));
  });
});
