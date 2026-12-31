import { compactId } from "@nido/core/addresses";
import type { ApiErrorBody, TrashListItem } from "@nido/core/content-contract";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";

// pdf.js can't run under happy-dom.
vi.mock("@/components/nido/preview/pdf-reader", () => ({
  loadPdfJs: () => Promise.reject(new Error("No pdf.js here")),
  PDF_ASSET_URLS: {},
}));

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;
const entryId = "0193a000-0000-7000-8000-000000000001";

const idOf = (path: string) => {
  const id = demoAnswers.byPath[path]?.id;
  if (!id) throw new Error(`No ID for ${path}.`);
  return id;
};

const entry = (fields: Partial<TrashListItem> & Pick<TrashListItem, "name">) =>
  ({
    id: entryId,
    path: `areas/${fields.name}`,
    kind: "page",
    role: null,
    chat: null,
    trashedAt: "2026-12-06T09:14:00.000Z",
    expiresAt: null,
    size: 1_200,
    items: null,
    pages: 0,
    projects: 0,
    damaged: false,
    ...fields,
  }) satisfies TrashListItem;

/**
 * The trash holds `trashed` until a restore, and every read the page makes is noted. Reads with
 * `entry` get the demo's answers, as if the item were still there.
 */
function serveTrash(trashed: TrashListItem[]) {
  let entries = trashed;
  const reads: URL[] = [];
  const restores: unknown[] = [];
  server.use(
    http.get("/v1/nests/:nestId/trash", () =>
      HttpResponse.json({ nestId, retention: "30-days", entries }),
    ),
    http.get("/v1/nests/:nestId/*", ({ request }) => {
      reads.push(new URL(request.url));
      return undefined;
    }),
    http.post("/v1/nests/:nestId/trash/:entryId/restore", async ({ request }) => {
      restores.push(await request.json());
      const restored = entries[0]!;
      entries = [];
      return HttpResponse.json({
        status: "restored",
        path: restored.path,
        beside: false,
        replaced: null,
        changeId: null,
      });
    }),
  );
  return { reads, restores };
}

/** `/v1/items/:id` answers the item is in the trash until it's restored. */
function trashedById(id: string, path: string) {
  let trashed = true;
  server.use(
    http.get(`/v1/items/${id}`, () =>
      trashed
        ? HttpResponse.json<ApiErrorBody>(
            {
              error: {
                code: "item-not-found",
                nestId,
                trash: { entryId, path, trashedAt: "2026-12-06T09:14:00.000Z", expiresAt: null },
              },
            },
            { status: 404 },
          )
        : undefined,
    ),
  );
  return { restore: () => (trashed = false) };
}

const bar = () => screen.findByRole("status", { name: "Trash" }, firstPage);

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("a trashed item", () => {
  it(
    "opens from its entry's address, read-only under the bar, read from the trash",
    firstPageTest,
    async () => {
      const { reads } = serveTrash([entry({ name: "health" })]);
      renderNido(`${nest}/trash/${entryId}`);
      expect(await bar()).toHaveTextContent("This item is in the trash.");
      expect(
        await screen.findByRole("heading", { level: 1, name: "health" }, firstPage),
      ).toBeVisible();
      expect(within(await bar()).getByRole("button", { name: "Restore" })).toBeEnabled();
      // No Mode, Favorite or Share: More actions has only what reads it.
      expect(screen.queryByRole("combobox", { name: "Mode" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Favorite" })).toBeNull();
      const more = screen.getByRole("button", { name: "More actions" });
      // Usable once the item is in.
      await waitFor(() => expect(more.closest("[inert]")).toBeNull());
      fireEvent.click(more);
      const menu = await screen.findByRole("menu");
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["Copy link", "Download", "View details"]);
      // The Page is read from its entry.
      const document = reads.find((url) => url.pathname.endsWith("/items/document"));
      expect(document?.searchParams.get("entry")).toBe(entryId);
      expect(document?.searchParams.get("path")).toBe("areas/health");
      // Its tab is the entry's, named after the item.
      expect(screen.getByRole("tab", { name: /Health/ })).toBeInTheDocument();
    },
  );

  it(
    "shows a Collection as the page it is: its items aren't read there",
    firstPageTest,
    async () => {
      const reads = serveTrash([entry({ name: "health" })]).reads;
      const page = demoAnswers.byPath["areas/health"];
      server.use(
        http.get("/v1/nests/:nestId/items/by-path", () =>
          HttpResponse.json({ ...page, modes: ["collection", ...(page?.modes ?? [])] }),
        ),
      );
      renderNido(`${nest}/trash/${entryId}`);
      await screen.findByRole("heading", { level: 1, name: "health" }, firstPage);
      await waitFor(() => expect(document.querySelector(".nido-page-content")).not.toBeNull());
      expect(screen.queryByRole("tablist", { name: "Views" })).toBeNull();
      expect(reads.some((url) => url.pathname.endsWith("/items/collection"))).toBe(false);
    },
  );

  it("never saves: the Page takes no typing", firstPageTest, async () => {
    serveTrash([entry({ name: "health" })]);
    renderNido(`${nest}/trash/${entryId}`);
    await screen.findByRole("heading", { level: 1, name: "health" }, firstPage);
    await waitFor(() =>
      expect(document.querySelector(".nido-page-content [contenteditable]")).not.toBeNull(),
    );
    expect(
      document
        .querySelector(".nido-page-content [contenteditable]")
        ?.getAttribute("contenteditable"),
    ).toBe("false");
  });

  it(
    "lists a trashed folder's items in rows that open nothing and have no menu",
    firstPageTest,
    async () => {
      const { reads } = serveTrash([
        entry({ name: "inbox", path: "inbox", kind: "container", size: null, items: 3 }),
      ]);
      renderNido(`${nest}/trash/${entryId}`);
      await bar();
      const table = await screen.findByRole("table", {}, firstPage);
      expect(await within(table).findByText("notes.log")).toBeInTheDocument();
      expect(within(table).queryAllByRole("link")).toEqual([]);
      expect(within(table).queryByRole("button", { name: /More actions/ })).toBeNull();
      expect(
        within(table)
          .getAllByRole("columnheader")
          .map((cell) => cell.textContent),
      ).toEqual(["Name", "Date modified", "Size", "Type"]);
      expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
      // Items in a trashed folder can’t be dragged.
      const mouse = { pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: 1 };
      document.elementFromPoint = () => null;
      fireEvent.pointerDown(within(table).getByText("notes.log"), { ...mouse, button: 0 });
      fireEvent.pointerMove(document.body, { ...mouse, clientX: 60 });
      await act(() => new Promise((resolve) => setTimeout(resolve, 40)));
      expect(document.querySelector("[data-drag-label]")).toBeNull();
      fireEvent.pointerUp(document.body, { ...mouse, buttons: 0 });
      const listing = reads.find(
        (url) => url.pathname.endsWith("/items") && url.searchParams.has("entry"),
      );
      expect(listing?.searchParams.get("entry")).toBe(entryId);
      expect(listing?.searchParams.get("path")).toBe("inbox");
    },
  );

  it(
    "shows in the tab open at the item's own address, and is the item again after Restore",
    firstPageTest,
    async () => {
      const id = idOf("areas/health");
      const { restores } = serveTrash([entry({ name: "health" })]);
      const byId = trashedById(id, "areas/health");
      const address = `${nest}/p/health-${compactId(id)}`;
      const router = renderNido(address);
      expect(await bar()).toHaveTextContent("This item is in the trash.");
      expect(router.state.location.pathname).toBe(address);

      byId.restore();
      const restore = within(await bar()).getByRole("button", { name: "Restore" });
      await waitFor(() => expect(restore).toBeEnabled());
      fireEvent.click(restore);
      expect(await screen.findByText("Restored", { exact: false }, firstPage)).toBeVisible();
      expect(restores).toEqual([{}]);
      await waitFor(() => expect(screen.queryByRole("status", { name: "Trash" })).toBeNull());
      await waitFor(() => expect(router.state.location.pathname).toBe(address));
    },
  );

  it("asks before restoring over a taken name, as the Trash does", firstPageTest, async () => {
    serveTrash([entry({ name: "health" })]);
    server.use(
      http.post("/v1/nests/:nestId/trash/:entryId/restore", () =>
        HttpResponse.json<ApiErrorBody>(
          { error: { code: "name-taken", message: "Taken." } },
          { status: 409 },
        ),
      ),
    );
    renderNido(`${nest}/trash/${entryId}`);
    const restore = within(await bar()).getByRole("button", { name: "Restore" });
    await waitFor(() => expect(restore).toBeEnabled());
    fireEvent.click(restore);
    const dialog = await screen.findByRole("dialog", {}, firstPage);
    expect(within(dialog).getByText("Name already taken")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(await bar()).getByRole("button", { name: "Restore" })).toBeEnabled();
  });

  it(
    "says an item inside a trashed folder is there, at its own address",
    firstPageTest,
    async () => {
      const id = idOf("areas/health");
      server.use(
        http.get(`/v1/items/${id}`, () =>
          HttpResponse.json<ApiErrorBody>(
            {
              error: {
                code: "item-not-found",
                nestId,
                lastKnownPath: "areas/health",
                insideTrashed: { entryId, path: "areas" },
              },
            },
            { status: 404 },
          ),
        ),
      );
      renderNido(`${nest}/p/health-${compactId(id)}`);
      const line = await screen.findByText(/which is in the trash/, {}, firstPage);
      expect(line).toHaveTextContent("areas/health is inside areas, which is in the trash.");
      expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
    },
  );

  it(
    "still shows today's page for an item that's gone and not in the trash",
    firstPageTest,
    async () => {
      const gone = "01900000-0000-7000-8000-00000000ffff";
      server.use(
        http.get(`/v1/items/${gone}`, () =>
          HttpResponse.json<ApiErrorBody>(
            {
              error: {
                code: "item-not-found",
                nestId,
                lastKnownPath: "resources/gone.txt",
                nearestExistingParent: "resources",
              },
            },
            { status: 404 },
          ),
        ),
      );
      renderNido(`${nest}/f/gone-txt-${compactId(gone)}`);
      expect(await screen.findByRole("heading", { name: "Not found" }, firstPage)).toBeVisible();
      expect(screen.queryByRole("status", { name: "Trash" })).toBeNull();
    },
  );
});
