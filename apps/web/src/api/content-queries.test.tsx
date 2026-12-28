import type { PageDocument } from "@nido/core/content-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { server } from "@/test/msw-server";
import {
  contentKeys,
  nestPath,
  useFolder,
  useIdentifyItem,
  useNameSearch,
  usePageDocument,
  usePages,
} from "./content-queries";
import { createNidoQueryClient } from "./query-client";
import { readingOf } from "./readings";

afterEach(() => {
  vi.restoreAllMocks();
  server.events.removeAllListeners();
});

function respond(body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 }));
}

function setup() {
  const queryClient = createNidoQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

describe("content queries", () => {
  it("asks for a folder by path, with the peek only when it's on", async () => {
    const fetchSpy = respond({ parent: null, items: [], hiddenCount: 0, revision: "r" });
    const { wrapper } = setup();
    renderHook(() => useFolder("home-1", "inbox/a b"), { wrapper });
    renderHook(() => useFolder("home-1", ".", { showHidden: true }), { wrapper });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
      "/v1/nests/home-1/items?path=inbox%2Fa+b",
      "/v1/nests/home-1/items?path=.&showHidden=true",
    ]);
  });

  it("returns a new folder listing with the same row objects when only the reading changes", async () => {
    const listing = {
      parent: demoAnswers.byPath["inbox"],
      items: [demoAnswers.byPath["inbox/quick-note.md"]],
      hiddenCount: 0,
      revision: "r",
    };
    let count = 3;
    server.use(
      http.get("/v1/nests/:nestId/items", () =>
        HttpResponse.json(listing, { headers: { "nido-move-count": `run.${count}` } }),
      ),
    );
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useFolder("nest-1", "inbox"), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    const first = result.current.data!;
    expect(readingOf(first)).toBe("run.3");

    count = 4;
    await queryClient.refetchQueries({ queryKey: contentKeys.folder("nest-1", "inbox") });
    await waitFor(() => expect(result.current.data).not.toBe(first));
    const second = result.current.data!;
    expect(readingOf(second)).toBe("run.4");
    expect(second.items[0]).toBe(first.items[0]);
    expect(readingOf(second.items[0]!)).toBe("run.4");
  });

  it("doesn't search for a blank name", () => {
    const fetchSpy = respond({ items: [], truncated: false });
    const { wrapper } = setup();
    const { result } = renderHook(() => useNameSearch("home-1", "  "), { wrapper });
    expect(result.current.fetchStatus).toBe("idle");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("searches only Pages when asked, apart from a search for every kind", async () => {
    const fetchSpy = respond({ items: [], truncated: false });
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useNameSearch("home-1", "pack", { type: "page" }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const url = String(fetchSpy.mock.calls[0]?.[0]);
    expect(new URL(url, "http://nido.test").searchParams.get("type")).toBe("page");
    expect(queryClient.getQueryData(contentKeys.nameSearch("home-1", "pack"))).toBeUndefined();
  });

  it("doesn't read the Pages list while it isn't wanted", () => {
    const fetchSpy = respond({ groups: [] });
    const { wrapper } = setup();
    const { result } = renderHook(() => usePages("home-1", { enabled: false }), { wrapper });
    expect(result.current.fetchStatus).toBe("idle");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refreshes only the item's folder and its own answers after identify", async () => {
    const id = "0199a6c4-0000-7000-8000-000000000001";
    respond({ id, created: true, store: "records" });
    const { queryClient, wrapper } = setup();
    const refreshed = [
      contentKeys.folder("home-1", "inbox"),
      contentKeys.folder("home-1", "inbox", { showHidden: true }),
      contentKeys.itemText("home-1", "inbox/a.md", false),
      contentKeys.itemByPath("home-1", "inbox/a.md"),
    ];
    const kept = [
      contentKeys.folder("home-2", "inbox"),
      contentKeys.folder("home-1", "."),
      contentKeys.folder("home-1", "inbox/sub"),
      contentKeys.pages("home-1"),
      contentKeys.itemText("home-1", "inbox/b.md", false),
    ];
    for (const key of [...refreshed, ...kept]) queryClient.setQueryData(key, "answer");
    const { result } = renderHook(() => useIdentifyItem(), { wrapper });

    await result.current.mutateAsync({ nestId: "home-1", path: "inbox/a.md" });
    const invalidated = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated;
    expect(refreshed.map(invalidated)).toEqual(refreshed.map(() => true));
    expect(kept.map(invalidated)).toEqual(kept.map(() => false));
  });

  describe("a Page's document", () => {
    const nestId = demoAnswers.nest.id;
    const path = "resources/syntax-tour";
    const tour = demoAnswers.documents[path]!;
    const documentUrl = (query: Record<string, string>) =>
      nestPath(nestId, "/items/document", { path, ...query });

    /** Reads the tour from the demo answers, counting the requests that reach `fetch`. */
    async function readTour() {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const answers: unknown[] = [];
      server.events.on("response:mocked", async ({ response }) => {
        answers.push(await response.clone().json());
      });
      const { queryClient, wrapper } = setup();
      const { result } = renderHook(() => usePageDocument(nestId, path, { id: tour.pageId }), {
        wrapper,
      });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      const first = result.current.data;
      // What a change in the Page's folder does (`isStaleAfter()`).
      const readAgain = () =>
        queryClient.invalidateQueries({ queryKey: contentKeys.pageDocument(nestId, path) });
      return { fetchSpy, answers, result, first, readAgain };
    }

    it("reads it whole the first time", async () => {
      const { fetchSpy, first } = await readTour();
      expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([documentUrl({})]);
      expect(first).toEqual(tour);
    });

    it("keeps the document it holds when the file still has its revision", async () => {
      const { fetchSpy, answers, result, first, readAgain } = await readTour();
      await readAgain();
      expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
        documentUrl({}),
        documentUrl({ unlessRevision: tour.revision }),
      ]);
      await waitFor(() => expect(answers).toHaveLength(2));
      expect(answers[1]).toEqual({
        schema: "nido.page-document.v1",
        unchanged: true,
        revision: tour.revision,
      });
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.error).toBeNull();
      // The same object, so nothing that shows it renders again.
      expect(result.current.data).toBe(first);
    });

    it("downloads a changed file once", async () => {
      const changed: PageDocument = { ...tour, revision: "changed", blocks: tour.blocks.slice(1) };
      const { fetchSpy, result, readAgain } = await readTour();
      server.use(
        http.get("/v1/nests/:nestId/items/document", ({ request }) =>
          new URL(request.url).searchParams.get("unlessRevision") === "changed"
            ? HttpResponse.json({ schema: changed.schema, unchanged: true, revision: "changed" })
            : HttpResponse.json(changed),
        ),
      );
      await readAgain();
      await waitFor(() => expect(result.current.data).toEqual(changed));
      await readAgain();
      expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
        documentUrl({}),
        documentUrl({ unlessRevision: tour.revision }),
        documentUrl({ unlessRevision: "changed" }),
      ]);
      expect(result.current.data).toEqual(changed);
    });

    it("keeps its own document when the read at its path is another Page's", async () => {
      // Its file moved away and another Page took its place before the Page heard where it went.
      const other: PageDocument = {
        ...tour,
        pageId: "01900000-0000-7000-8000-0000000000ff",
        revision: "other",
        blocks: tour.blocks.slice(1),
      };
      const { result, first, readAgain } = await readTour();
      server.use(http.get("/v1/nests/:nestId/items/document", () => HttpResponse.json(other)));
      await readAgain();
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data).toBe(first);
    });

    it("takes a changed read of a Page whose file holds another ID than the one listed", async () => {
      // A Page copied inside a Git repository: its file keeps the ID it was copied with.
      const listed = "0199a6c4-0000-7000-8000-0000000000cc";
      const { queryClient, wrapper } = setup();
      const { result } = renderHook(() => usePageDocument(nestId, path, { id: listed }), {
        wrapper,
      });
      await waitFor(() => expect(result.current.data).toEqual(tour));
      const changed: PageDocument = { ...tour, revision: "changed", blocks: tour.blocks.slice(1) };
      server.use(http.get("/v1/nests/:nestId/items/document", () => HttpResponse.json(changed)));
      await queryClient.invalidateQueries({ queryKey: contentKeys.pageDocument(nestId, path) });
      await waitFor(() => expect(result.current.data).toEqual(changed));
    });

    it("takes its own read when opened where another Page was read before", async () => {
      const before: PageDocument = {
        ...tour,
        pageId: "01900000-0000-7000-8000-0000000000ff",
        revision: "before",
        blocks: tour.blocks.slice(1),
      };
      const { queryClient, wrapper } = setup();
      queryClient.setQueryData(contentKeys.pageDocument(nestId, path), before);
      // The folder change that put the other Page here, with nothing showing the path.
      await queryClient.invalidateQueries({ queryKey: contentKeys.pageDocument(nestId, path) });
      const { result } = renderHook(() => usePageDocument(nestId, path, { id: tour.pageId }), {
        wrapper,
      });
      await waitFor(() => expect(result.current.data).toEqual(tour));
    });

    it("gives another Page opened later at the path its own read, not the document kept", async () => {
      const other: PageDocument = {
        ...tour,
        pageId: "01900000-0000-7000-8000-0000000000ff",
        revision: "other",
        blocks: tour.blocks.slice(1),
      };
      const { queryClient, wrapper } = setup();
      const key = contentKeys.pageDocument(nestId, path);
      const first = renderHook(() => usePageDocument(nestId, path, { id: tour.pageId }), {
        wrapper,
      });
      await waitFor(() => expect(first.result.current.data).toEqual(tour));
      // The tour's file moved away and the other Page took its place: the tour keeps its document.
      server.use(http.get("/v1/nests/:nestId/items/document", () => HttpResponse.json(other)));
      await queryClient.invalidateQueries({ queryKey: key });
      await waitFor(() => expect(first.result.current.isFetching).toBe(false));
      expect(first.result.current.data).toEqual(tour);
      // The tour heard where it went, and the other Page is opened.
      first.unmount();
      const reads = vi.spyOn(globalThis, "fetch");
      const opened = renderHook(() => usePageDocument(nestId, path, { id: other.pageId }), {
        wrapper,
      });
      await waitFor(() => expect(opened.result.current.data).toEqual(other));
      expect(reads).toHaveBeenCalledTimes(1);
    });

    describe("when the Page moves", () => {
      const id = "0199a6c4-0000-7000-8000-0000000000aa";

      /** Answers the tour at any path; unchanged when asked with its revision. */
      function answerAnywhere() {
        const fetchSpy = vi.spyOn(globalThis, "fetch");
        server.use(
          http.get("/v1/nests/:nestId/items/document", ({ request }) =>
            new URL(request.url).searchParams.get("unlessRevision") === tour.revision
              ? HttpResponse.json({ schema: tour.schema, unchanged: true, revision: tour.revision })
              : HttpResponse.json(tour),
          ),
        );
        return fetchSpy;
      }

      async function openAt(first: string, itemId: string | null = id) {
        const fetchSpy = answerAnywhere();
        const { wrapper } = setup();
        const view = renderHook(
          ({ at, of }: { at: string; of: string | null }) =>
            usePageDocument(nestId, at, { id: of }),
          { wrapper, initialProps: { at: first, of: itemId } },
        );
        await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
        return { fetchSpy, view, held: view.result.current.data };
      }

      it("keeps the document it holds when renamed, and checks its revision", async () => {
        const to = "resources/syntax tour 2";
        const { fetchSpy, view, held } = await openAt(path);
        view.rerender({ at: to, of: id });
        // No pending read, so the editor isn't put back to a placeholder and built again.
        expect(view.result.current.isPending).toBe(false);
        expect(view.result.current.data).toBe(held);
        await waitFor(() => expect(view.result.current.isFetching).toBe(false));
        expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
          documentUrl({}),
          nestPath(nestId, "/items/document", { path: to, unlessRevision: tour.revision }),
        ]);
        expect(view.result.current.data).toBe(held);
      });

      it("shows the document it holds when moved to another folder, and reads it there in full", async () => {
        // Its links go from the new folder now, though the file is the same.
        const to = "projects/syntax-tour";
        const { fetchSpy, view, held } = await openAt(path);
        view.rerender({ at: to, of: id });
        expect(view.result.current.isPending).toBe(false);
        expect(view.result.current.data).toBe(held);
        await waitFor(() => expect(view.result.current.isFetching).toBe(false));
        expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
          documentUrl({}),
          nestPath(nestId, "/items/document", { path: to }),
        ]);
        expect(view.result.current.data).not.toBe(held);
        expect(view.result.current.data).toEqual(tour);
      });

      it("keeps the document of a Page that got its ID after it was read", async () => {
        const { view, held } = await openAt(path, null);
        view.rerender({ at: path, of: id });
        view.rerender({ at: "resources/syntax tour 2", of: id });
        expect(view.result.current.isPending).toBe(false);
        expect(view.result.current.data).toBe(held);
      });

      it("reads another Page as its own", async () => {
        const { view } = await openAt(path);
        view.rerender({ at: "resources/other", of: "0199a6c4-0000-7000-8000-0000000000bb" });
        expect(view.result.current.isPending).toBe(true);
      });

      it("reads a Page with no ID by its new path", async () => {
        const { view } = await openAt(path, null);
        view.rerender({ at: "resources/other", of: null });
        expect(view.result.current.isPending).toBe(true);
      });
    });
  });
});
