import { compactId } from "@nido/core/addresses";
import type {
  ApiErrorBody,
  ItemDetails,
  NestChangeEvent,
  PageDocument,
} from "@nido/core/content-contract";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@nido/ui";
import { isPageDocument } from "@/api/api-guards";
import { demoAnswers } from "@/demo/demo-answers";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { stubElementSize } from "@/test/element-size";
import { FakeEventSource } from "@/test/fake-event-source";
import { parentPath } from "@/lib/nest-path";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;
// An image, as happy-dom loads no images; a PDF's <iframe> would log that it can't load.
const png = demoAnswers.byPath["resources/samples/sample.png"]!;
const pngAddress = `${nest}/f/sample-png-${compactId(png.id!)}`;

/** Sends `event` down the Nest's change stream, as the API does when something changes on disk. */
function change(event: NestChangeEvent) {
  const stream = FakeEventSource.instances.find((source) => source.url.endsWith("/events"));
  if (!stream) throw new Error("The Nest's change stream isn't open.");
  act(() => stream.emit("change", event));
}

/** The toast that says where the open item moved, once it shows. */
const movedToast = () =>
  waitFor(() => {
    const shown = screen
      .queryAllByRole("dialog")
      .find(({ textContent }) => textContent?.startsWith("Moved from"));
    if (!shown) throw new Error("No move toast yet.");
    return shown;
  });

beforeEach(() => vi.stubGlobal("EventSource", FakeEventSource));

afterEach(() => {
  cleanup();
  // Toasts live in the one toast manager, outside the rendered tree.
  toast.close();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  FakeEventSource.reset();
});

describe("live changes", firstPageTest, () => {
  it("shows a file added on disk in the open folder, without a skeleton", async () => {
    stubElementSize({ width: 1200, height: 800 });
    renderNido(`${nest}/open?path=resources%2Fsamples`);
    expect(await screen.findByText("sample.zip", {}, firstPage)).toBeInTheDocument();

    const listing = demoAnswers.listings.shown["resources/samples"]!;
    const added = { ...png, name: "added.png", path: "resources/samples/added.png", id: null };
    server.use(
      http.get(`/v1/nests/${nestId}/items`, () =>
        HttpResponse.json({ ...listing, items: [added, ...listing.items] }),
      ),
    );
    change({ type: "folder-changed", path: "resources/samples" });
    expect(await screen.findByText("added.png")).toBeInTheDocument();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("follows the open item to another folder and says where it went", async () => {
    renderNido(pngAddress);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "sample.png" })).toBeInTheDocument(),
    );

    const details: ItemDetails = {
      ...demoAnswers.byId[png.id!]!,
      summary: { ...png, path: "archive/sample.png" },
      ancestorPaths: ["archive"],
    };
    server.use(http.get(`/v1/items/${png.id}`, () => HttpResponse.json(details)));
    change({ type: "moved", id: png.id!, fromPath: png.path, path: "archive/sample.png" });
    const shown = await movedToast();
    expect(shown).toHaveTextContent("Moved from resources/samples to archive");
    expect(within(shown).getByText("resources/samples").tagName).toBe("CODE");
    expect(within(shown).getByText("archive").tagName).toBe("CODE");
    expect(screen.getByRole("heading", { name: "sample.png" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "archive" })).toBeInTheDocument();
  });

  it("finds where the open item went when the change arrives only as folder changes", async () => {
    renderNido(pngAddress);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "sample.png" })).toBeInTheDocument(),
    );

    const details: ItemDetails = {
      ...demoAnswers.byId[png.id!]!,
      summary: { ...png, path: "inbox/sample.png" },
      ancestorPaths: ["inbox"],
    };
    server.use(http.get(`/v1/items/${png.id}`, () => HttpResponse.json(details)));
    change({ type: "folder-changed", path: "resources/samples" });
    expect(await movedToast()).toHaveTextContent("Moved from resources/samples to inbox");
  });

  it("says where the open item was deleted from, with a link to its folder", async () => {
    const router = renderNido(pngAddress);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "sample.png" })).toBeInTheDocument(),
    );

    server.use(
      http.get(`/v1/items/${png.id}`, () =>
        HttpResponse.json<ApiErrorBody>({ error: { code: "item-not-found" } }, { status: 404 }),
      ),
    );
    change({ type: "deleted", id: png.id!, path: png.path });
    await waitFor(() =>
      expect(screen.getAllByRole("status").map(({ textContent }) => textContent)).toContain(
        "This item was deleted.",
      ),
    );
    expect(screen.getByRole("heading", { name: "Not found" })).toBeInTheDocument();
    expect(
      screen.getByText((_, element) =>
        element?.tagName === "P"
          ? element.textContent === "This item was deleted from Personal / resources / samples."
          : false,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Personal / resources / samples").tagName).toBe("CODE");
    fireEvent.click(screen.getByRole("link", { name: "Open parent folder" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toMatch(/\/d\/samples-[0-9a-f]{32}$/),
    );
  });

  it("reads a missing item again only after a change that could bring it back", async () => {
    let reads = 0;
    server.use(
      http.get(`/v1/items/${png.id}`, () => {
        reads += 1;
        return HttpResponse.json<ApiErrorBody>(
          { error: { code: "item-not-found" } },
          { status: 404 },
        );
      }),
    );
    renderNido(pngAddress);
    expect(
      await screen.findByRole("heading", { name: "Not found" }, { timeout: 10_000 }),
    ).toBeInTheDocument();
    const first = reads;

    change({
      type: "item-changed",
      id: "0192f0e0-0000-7000-8000-0000000000bb",
      path: "inbox/a.md",
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reads).toBe(first);
    change({ type: "folder-changed", path: "resources/samples" });
    await waitFor(() => expect(reads).toBe(first + 1));
  });

  describe("an open Page moved or renamed", () => {
    const tour = demoAnswers.byPath["resources/syntax-tour"]!;
    const tourDocument = demoAnswers.documents["resources/syntax-tour"]!;
    const tourAddress = `${nest}/p/syntax-tour-${compactId(tour.id!)}`;
    const withLimit = (limit: number): SettingsStreamState => ({
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "pages.warnAboveBlocks": limit },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    });

    /**
     * Moves the tour to `path` in the API's order: the old path reads as gone before the item says
     * where it went. The file then answers at `path`, with `there` when read in full.
     */
    async function moveTo(path: string, there: PageDocument = tourDocument) {
      const reads: string[] = [];
      server.events.on("request:start", ({ request }) => {
        if (request.url.includes("/items/document")) reads.push(request.url);
      });
      const readAt = (at: string) =>
        reads.some((url) => new URL(url, "http://nido").searchParams.get("path") === at);
      server.use(
        http.get("/v1/nests/:nestId/items/document", ({ request }) => {
          const query = new URL(request.url).searchParams;
          if (query.get("path") !== path) {
            return HttpResponse.json<ApiErrorBody>(
              { error: { code: "not-found", message: "Not found." } },
              { status: 404 },
            );
          }
          return query.get("unlessRevision") === tourDocument.revision
            ? HttpResponse.json({
                schema: tourDocument.schema,
                unchanged: true,
                revision: tourDocument.revision,
              })
            : HttpResponse.json<PageDocument>(there);
        }),
      );
      change({ type: "folder-changed", path: parentPath(tour.path) });
      await waitFor(() => expect(readAt(tour.path)).toBe(true));
      server.use(
        http.get(`/v1/items/${tour.id}`, () =>
          HttpResponse.json<ItemDetails>({
            ...demoAnswers.byId[tour.id!]!,
            summary: { ...tour, path, name: path.split("/").pop()! },
            ancestorPaths: [parentPath(path)],
          }),
        ),
      );
      change({ type: "moved", id: tour.id!, fromPath: tour.path, path });
      await waitFor(() => expect(readAt(path)).toBe(true));
      server.events.removeAllListeners("request:start");
    }

    /** Detect editor remounts by watching for removal. */
    function watchEditor() {
      const editor = document.querySelector(".ProseMirror");
      if (!editor) throw new Error("No editor.");
      let left = false;
      const observer = new MutationObserver(() => {
        if (!editor.isConnected) left = true;
      });
      observer.observe(document.body, { childList: true, subtree: true });
      return () => {
        observer.disconnect();
        return {
          left: left || !editor.isConnected,
          same: document.querySelector(".ProseMirror") === editor,
        };
      };
    }

    it.each([
      ["renamed", "resources/syntax tour 2"],
      ["moved to another folder", "projects/syntax-tour"],
    ])("keeps its editor when %s", async (_, path) => {
      renderNido(tourAddress);
      expect(await screen.findByRole("heading", { name: "Goals" })).toBeInTheDocument();
      const stop = watchEditor();
      await moveTo(path);
      expect(stop()).toEqual({ left: false, same: true });
    });

    it("moved to another folder, keeps its editor and takes where its links go from there", async () => {
      // The file is the same, so its revision is; its links now go from the new folder.
      const there: unknown = JSON.parse(
        JSON.stringify(tourDocument).replaceAll(
          '"path":"areas/health"',
          '"path":"projects/health"',
        ),
      );
      if (!isPageDocument(there)) throw new Error("The moved Page should still be a Page.");
      expect(there).not.toEqual(tourDocument);
      renderNido(tourAddress);
      expect(await screen.findByRole("heading", { name: "Goals" })).toBeInTheDocument();
      const editor = document.querySelector(".ProseMirror")!;
      expect(editor.querySelectorAll('[data-path="areas/health"]').length).toBeGreaterThan(0);
      const stop = watchEditor();
      await moveTo("projects/syntax-tour", there);
      await waitFor(() =>
        expect(editor.querySelectorAll('[data-path="areas/health"]')).toHaveLength(0),
      );
      expect(editor.querySelectorAll('[data-path="projects/health"]').length).toBeGreaterThan(0);
      expect(stop()).toEqual({ left: false, same: true });
    });

    it("keeps asking before opening a long Page not opened yet", async () => {
      renderNido(tourAddress, withLimit(1));
      expect(await screen.findByRole("button", { name: "Open anyway" })).toBeInTheDocument();
      let drawn = false;
      const observer = new MutationObserver(() => {
        if (document.querySelector(".ProseMirror")) drawn = true;
      });
      observer.observe(document.body, { childList: true, subtree: true });
      await moveTo("resources/syntax tour 2");
      observer.disconnect();
      expect(drawn).toBe(false);
      expect(screen.getByRole("button", { name: "Open anyway" })).toBeInTheDocument();
    });

    it("keeps a long Page opened anyway open", async () => {
      renderNido(tourAddress, withLimit(1));
      fireEvent.click(await screen.findByRole("button", { name: "Open anyway" }));
      expect(await screen.findByRole("heading", { name: "Goals" })).toBeInTheDocument();
      const stop = watchEditor();
      await moveTo("resources/syntax tour 2");
      expect(stop()).toEqual({ left: false, same: true });
      expect(screen.queryByRole("button", { name: "Open anyway" })).not.toBeInTheDocument();
    });
  });

  it("reads the open file's text again when it changes, or when the Nest resets", async () => {
    const textReads: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.url.includes("/items/text")) textReads.push(request.url);
    });
    renderNido(`${nest}/open?path=resources%2Fsamples%2Fnotes.txt`);
    await waitFor(() => expect(textReads).toHaveLength(1));

    change({ type: "item-changed", path: "resources/samples/notes.txt", id: null });
    await waitFor(() => expect(textReads).toHaveLength(2));
    change({ type: "reset" });
    await waitFor(() => expect(textReads).toHaveLength(3));
    server.events.removeAllListeners("request:start");
  });

  it("keeps an open Page's own document when a read at its path is another Page's", async () => {
    const tour = demoAnswers.byPath["resources/syntax-tour"]!;
    renderNido(`${nest}/p/syntax-tour-${compactId(tour.id!)}`);
    expect(await screen.findByRole("heading", { name: "Goals" }, firstPage)).toBeInTheDocument();
    // Its file moved away and the Health Page took its place before the Page heard where it went.
    server.use(
      http.get(`/v1/nests/${nestId}/items/document`, () =>
        HttpResponse.json(demoAnswers.documents["areas/health"]),
      ),
    );
    let answered = false;
    server.events.on("response:mocked", ({ request }) => {
      if (request.url.includes("/items/document")) answered = true;
    });
    change({ type: "item-changed", path: tour.path, id: null });
    await waitFor(() => expect(answered).toBe(true));
    // Lets the answer reach the editor.
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(screen.queryByText("Sleep and exercise.")).toBeNull();
    expect(screen.getByRole("heading", { name: "Goals" })).toBeInTheDocument();
    server.events.removeAllListeners("response:mocked");
  });

  it("shows another Page opened later at an open Page's old path with its own text", async () => {
    const tour = demoAnswers.byPath["resources/syntax-tour"]!;
    const health = demoAnswers.byPath["areas/health"]!;
    const router = renderNido(`${nest}/p/syntax-tour-${compactId(tour.id!)}`);
    expect(await screen.findByRole("heading", { name: "Goals" }, firstPage)).toBeInTheDocument();
    // The tour's file moved to "resources/moved", and the Health Page's took its place.
    const moved = "resources/moved";
    const answered: string[] = [];
    let held: Promise<void> | null = null;
    let answerHeld = () => {};
    server.use(
      http.get(`/v1/nests/${nestId}/items/document`, async ({ request }) => {
        const path = new URL(request.url).searchParams.get("path")!;
        answered.push(path);
        if (held) await held;
        return HttpResponse.json(
          path === moved
            ? demoAnswers.documents["resources/syntax-tour"]
            : demoAnswers.documents["areas/health"],
        );
      }),
      // Heard after the read where it was.
      http.get(`/v1/items/${tour.id}`, async () => {
        await waitFor(() => expect(answered).toContain(tour.path));
        return HttpResponse.json<ItemDetails>({
          ...demoAnswers.byId[tour.id!]!,
          summary: { ...tour, path: moved, name: "moved" },
        });
      }),
      http.get(`/v1/items/${health.id}`, () =>
        HttpResponse.json<ItemDetails>({
          ...demoAnswers.byId[health.id!]!,
          summary: { ...health, path: tour.path, name: tour.name },
          ancestorPaths: ["resources"],
        }),
      ),
    );
    change({ type: "folder-changed", path: "resources" });
    await waitFor(() => expect(answered).toContain(moved));
    expect(screen.getByRole("heading", { name: "Goals" })).toBeInTheDocument();
    expect(screen.queryByText("Sleep and exercise.")).toBeNull();

    // Until its own read answers, the Health Page shows placeholders, not the tour's text.
    held = new Promise((resolve) => (answerHeld = resolve));
    void router.navigate({ href: `${nest}/p/health-${compactId(health.id!)}` });
    await waitFor(() =>
      expect(
        screen.queryAllByRole("status").some((status) => status.textContent?.startsWith("Loading")),
      ).toBe(true),
    );
    await waitFor(() => expect(answered.filter((path) => path === tour.path)).toHaveLength(2));
    expect(screen.queryByRole("heading", { name: "Goals" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    answerHeld();
    expect(await screen.findByText("Sleep and exercise.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Goals" })).toBeNull();
  });

  it.each([
    ["once the change is heard", { heard: true, changed: false }],
    ["before the change is heard", { heard: false, changed: false }],
    ["after the other Page was read again with a change", { heard: true, changed: true }],
  ])(
    "shows another Page opened where the last read was another Page's once its own read answers, %s",
    async (_, { heard, changed }) => {
      const tour = demoAnswers.byPath["resources/syntax-tour"]!;
      const health = demoAnswers.byPath["areas/health"]!;
      const router = renderNido(`${nest}/p/syntax-tour-${compactId(tour.id!)}`);
      expect(await screen.findByRole("heading", { name: "Goals" }, firstPage)).toBeInTheDocument();
      if (changed) {
        // The tour changed on disk, or was typed in, and was read again.
        const read = demoAnswers.documents["resources/syntax-tour"]!;
        const blocks = structuredClone(read.blocks);
        const paragraph = blocks.find((block) => block.data.type === "paragraph")!;
        if (paragraph.data.type === "paragraph") {
          paragraph.data.inline = [
            { type: "text", value: "Changed on disk.", range: paragraph.range },
          ];
        }
        server.use(
          http.get(`/v1/nests/${nestId}/items/document`, () =>
            HttpResponse.json<PageDocument>({ ...read, revision: "changed", blocks }),
          ),
        );
        change({ type: "folder-changed", path: "resources" });
        expect(await screen.findByText("Changed on disk.")).toBeInTheDocument();
      }
      void router.navigate({ href: pngAddress });
      expect(await screen.findByRole("img", { name: "sample.png" })).toBeInTheDocument();

      // The tour went elsewhere, and the Health Page took its place; its read is slow.
      let answerHeld = () => {};
      const held = new Promise<void>((resolve) => (answerHeld = resolve));
      const answered: string[] = [];
      server.use(
        http.get(`/v1/nests/${nestId}/items/document`, async ({ request }) => {
          answered.push(new URL(request.url).searchParams.get("path")!);
          await held;
          return HttpResponse.json(demoAnswers.documents["areas/health"]);
        }),
        http.get(`/v1/items/${health.id}`, () =>
          HttpResponse.json<ItemDetails>({
            ...demoAnswers.byId[health.id!]!,
            summary: { ...health, path: tour.path, name: tour.name },
            ancestorPaths: ["resources"],
          }),
        ),
      );
      if (heard) change({ type: "folder-changed", path: "resources" });
      void router.navigate({ href: `${nest}/p/health-${compactId(health.id!)}` });
      await waitFor(() => expect(answered).toContain(tour.path));
      await waitFor(() =>
        expect(
          screen
            .queryAllByRole("status")
            .some((status) => status.textContent?.startsWith("Loading")),
        ).toBe(true),
      );
      expect(screen.queryByRole("heading", { name: "Goals" })).toBeNull();
      expect(screen.queryByText("Changed on disk.")).toBeNull();
      expect(document.querySelector(".nido-page-content [contenteditable=true]")).toBeNull();

      answerHeld();
      expect(await screen.findByText("Sleep and exercise.")).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Goals" })).toBeNull();
    },
  );

  it("says why another Page opened where the last read was another Page's fails to load", async () => {
    const tour = demoAnswers.byPath["resources/syntax-tour"]!;
    const health = demoAnswers.byPath["areas/health"]!;
    const router = renderNido(`${nest}/p/syntax-tour-${compactId(tour.id!)}`);
    expect(await screen.findByRole("heading", { name: "Goals" }, firstPage)).toBeInTheDocument();
    void router.navigate({ href: pngAddress });
    expect(await screen.findByRole("img", { name: "sample.png" })).toBeInTheDocument();

    // The Health Page is listed where the tour was, but its file is gone by the time it's read.
    server.use(
      http.get(`/v1/nests/${nestId}/items/document`, () =>
        HttpResponse.json<ApiErrorBody>(
          { error: { code: "not-found", message: "Not found." } },
          { status: 404 },
        ),
      ),
      http.get(`/v1/items/${health.id}`, () =>
        HttpResponse.json<ItemDetails>({
          ...demoAnswers.byId[health.id!]!,
          summary: { ...health, path: tour.path, name: tour.name },
          ancestorPaths: ["resources"],
        }),
      ),
    );
    change({ type: "folder-changed", path: "resources" });
    void router.navigate({ href: `${nest}/p/health-${compactId(health.id!)}` });
    expect(
      await screen.findByText("Unable to load this Page. It isn't there anymore."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Goals" })).toBeNull();
  });
});
