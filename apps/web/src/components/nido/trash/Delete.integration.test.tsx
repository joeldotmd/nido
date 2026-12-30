import { compactId } from "@nido/core/addresses";
import type { TrashListItem } from "@nido/core/content-contract";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@nido/ui";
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
const trashAddress = `${nest}/trash`;

const entry = (fields: Partial<TrashListItem> & Pick<TrashListItem, "id" | "name">) =>
  ({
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

const health = entry({ id: "0193a000-0000-7000-8000-000000000001", name: "health" });
const fitness = entry({ id: "0193a000-0000-7000-8000-000000000002", name: "fitness" });

type Sent = { method: string; path: string; body: unknown };

/**
 * The trash holds `start`, read again after each change. Previews answer `preview`; deletes and
 * "Empty trash" answer through `press`, and what they're sent is noted.
 */
function serveDeletes({
  start = [],
  preview = {},
  press = () => undefined,
}: {
  start?: TrashListItem[];
  preview?: object;
  press?: (sent: Sent) => Response | undefined;
}) {
  let entries = start;
  const sent: Sent[] = [];
  const note = async (request: Request) => {
    const one = {
      method: request.method,
      path: `${new URL(request.url).pathname.replace(`/v1/nests/${nestId}`, "")}${new URL(request.url).search}`,
      body: await request.json(),
    };
    sent.push(one);
    return one;
  };
  const answerPreview = (path: string | null, name: string, kind: string) =>
    HttpResponse.json({ nestId, path, name, kind, items: null, versionHistory: null, ...preview });
  server.use(
    http.get("/v1/nests/:nestId/trash", () =>
      HttpResponse.json({ nestId, retention: "30-days", entries }),
    ),
    http.get("/v1/nests/:nestId/items/delete-preview", ({ request }) => {
      const path = new URL(request.url).searchParams.get("path") ?? "";
      return answerPreview(path, path.split("/").at(-1) ?? path, "container");
    }),
    http.get("/v1/nests/:nestId/trash/:entryId/delete-preview", ({ params }) => {
      const found = entries.find((one) => one.id === params.entryId);
      return found
        ? answerPreview(found.path, found.name, found.kind)
        : HttpResponse.json(
            {
              error: {
                code: "not-in-trash",
                message: "Unable to delete the item: not found in trash",
              },
            },
            { status: 404 },
          );
    }),
    http.post("/v1/nests/:nestId/items/delete", async ({ request }) => {
      const one = await note(request);
      const { path } = one.body as { path: string };
      return (
        press(one) ??
        HttpResponse.json({ status: "deleted", nestId, path, kind: "container", items: 4 })
      );
    }),
    http.delete("/v1/nests/:nestId/trash/:entryId", async ({ request, params }) => {
      const one = await note(request);
      const found = entries.find((item) => item.id === params.entryId);
      const answer = press(one);
      if (answer) return answer;
      entries = entries.filter((item) => item.id !== params.entryId);
      return HttpResponse.json({
        status: "deleted",
        nestId,
        entryId: params.entryId,
        path: found?.path,
      });
    }),
    http.delete("/v1/nests/:nestId/trash", async ({ request }) => {
      const one = await note(request);
      const answer = press(one);
      if (answer) return answer;
      const { entryIds } = one.body as { entryIds: string[] };
      const deleted = entries.filter((item) => entryIds.includes(item.id)).length;
      entries = entries.filter((item) => !entryIds.includes(item.id));
      return HttpResponse.json({ status: "emptied", nestId, deleted });
    }),
  );
  return { sent };
}

const question = () => screen.findByRole("dialog", { name: /^(Delete|Empty trash)$/ }, firstPage);
const findToast = (text: string) =>
  waitFor(() => {
    const found = within(document.body)
      .queryAllByRole("dialog")
      .find((shown) => shown.textContent?.includes(text));
    if (!found) throw new Error(`No toast says ${text}.`);
    return found;
  }, firstPage);

async function openMenuOn(name: string) {
  const explorer = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
  fireEvent.contextMenu(await within(explorer).findByRole("button", { name }, firstPage), {
    clientX: 10,
    clientY: 10,
  });
  return screen.findByRole("menu", { name: `Actions for ${name}` });
}

const rowOf = async (name: string) => {
  const table = await screen.findByRole("table", { name: "Trash" }, firstPage);
  return waitFor(() => {
    const found = within(table)
      .getAllByRole("row")
      .find((row) => row.textContent?.includes(name));
    if (!found) throw new Error(`No row for ${name}.`);
    return found;
  }, firstPage);
};

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("Delete", () => {
  it(
    "asks first, with Cancel last, then deletes and closes the item's tab",
    firstPageTest,
    async () => {
      const add = vi.spyOn(toast, "add");
      const { sent } = serveDeletes({ preview: { items: 14, versionHistory: "kept" } });
      renderNido(nest);
      const explorer = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
      fireEvent.click(
        await within(explorer).findByRole("button", { name: "resources" }, firstPage),
      );
      expect(await screen.findByRole("tab", { name: /resources/ }, firstPage)).toBeInTheDocument();

      const remove = within(await openMenuOn("resources")).getByRole("menuitem", {
        name: "Delete",
      });
      expect(remove).toHaveAttribute("data-variant", "destructive");
      fireEvent.click(remove);
      const dialog = await question();
      expect(dialog).toHaveTextContent(
        "This will permanently delete the “resources” folder and all 14 items inside it. You can still find earlier versions in this Nest's version history.",
      );
      const buttons = within(dialog)
        .getAllByRole("button")
        .filter((button) => button.dataset.slot !== "dialog-close");
      expect(buttons.map((button) => button.textContent)).toEqual(["Delete", "Cancel"]);
      expect(sent).toEqual([]);

      fireEvent.click(buttons[0]!);
      await findToast("Deleted resources");
      expect(sent).toEqual([
        {
          method: "POST",
          path: "/items/delete",
          body: { path: "resources", seen: "demo.0", confirmed: true },
        },
      ]);
      // A plain message: no Undo.
      expect(add).toHaveBeenCalledWith(
        expect.not.objectContaining({ actionProps: expect.anything() }),
      );
      await waitFor(() => expect(screen.queryByRole("tab", { name: /resources/ })).toBeNull());
    },
  );

  it("asks first on a focused row's key, then gives focus back", firstPageTest, async () => {
    const { sent } = serveDeletes({});
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
    const row = await within(explorer).findByRole("button", { name: "resources" }, firstPage);
    row.focus();
    fireEvent.keyDown(row, { code: "Delete", key: "Delete", shiftKey: true });
    const dialog = await question();
    expect(sent).toEqual([]);
    // The key does nothing more while the question is open.
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "Cancel" }), {
      code: "Delete",
      key: "Delete",
      shiftKey: true,
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete" })).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
    expect(sent).toEqual([]);
  });

  it("asks first on the key its open menu shows, as a click does", firstPageTest, async () => {
    const { sent } = serveDeletes({});
    renderNido(nest);
    const menu = await openMenuOn("resources");
    const remove = within(menu).getByRole("menuitem", { name: "Delete" });
    remove.focus();
    expect(fireEvent.keyDown(remove, { code: "Delete", key: "Delete", shiftKey: true })).toBe(
      false,
    );
    await question();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(sent).toEqual([]);
  });

  it("deletes nothing on Cancel", firstPageTest, async () => {
    const { sent } = serveDeletes({});
    renderNido(nest);
    fireEvent.click(
      within(await openMenuOn("resources")).getByRole("menuitem", { name: "Delete" }),
    );
    fireEvent.click(within(await question()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete" })).toBeNull());
    expect(sent).toEqual([]);
  });

  it("says why when Core refuses, until it's closed", firstPageTest, async () => {
    const add = vi.spyOn(toast, "add");
    const refusal = "Unable to delete `resources`: you don't have the necessary permissions.";
    serveDeletes({
      press: () =>
        HttpResponse.json(
          {
            error: {
              code: "not-permitted",
              message: refusal,
              refusal: { action: "delete", path: "resources", systemCode: "EACCES", partial: true },
            },
          },
          { status: 403 },
        ),
    });
    renderNido(nest);
    fireEvent.click(
      within(await openMenuOn("resources")).getByRole("menuitem", { name: "Delete" }),
    );
    fireEvent.click(within(await question()).getByRole("button", { name: "Delete" }));
    await findToast(
      "You don't have permission to delete resources. Some items inside it may already have been deleted.",
    );
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ timeout: 0 }));
  });

  it(
    "says why when the API can't follow the row, at the question and at Delete",
    firstPageTest,
    async () => {
      // Simulate a delete preview for a row loaded before the API restarted.
      const stale = "This view is out of date. Try again.";
      const refused = () =>
        HttpResponse.json({ error: { code: "reading-stale", message: stale } }, { status: 409 });
      const { sent } = serveDeletes({ press: refused });
      let previewRefused = true;
      const readsAgain: string[] = [];
      server.use(
        http.get("/v1/nests/:nestId/items/delete-preview", () =>
          previewRefused ? refused() : undefined,
        ),
        http.get("/v1/items/:id", ({ params }) => {
          readsAgain.push(String(params.id));
          return undefined;
        }),
      );
      const add = vi.spyOn(toast, "add");
      renderNido(nest);
      fireEvent.click(
        within(await openMenuOn("resources")).getByRole("menuitem", { name: "Delete" }),
      );
      await findToast(stale);
      expect(add).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(readsAgain).toEqual([demoAnswers.byPath["resources"]?.id]));

      // Let the preview succeed so we can check the same error after the user confirms deletion.
      previewRefused = false;
      fireEvent.click(
        within(await openMenuOn("resources")).getByRole("menuitem", { name: "Delete" }),
      );
      fireEvent.click(within(await question()).getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
      expect(sent).toHaveLength(1);
      expect(add.mock.calls[1]?.[0].title).toEqual(add.mock.calls[0]?.[0].title);
      expect(screen.queryByRole("dialog", { name: "Delete" })).toBeNull();
    },
  );

  it("deletes a trashed item from its row's menu", firstPageTest, async () => {
    const { sent } = serveDeletes({ start: [health, fitness] });
    renderNido(trashAddress);
    fireEvent.contextMenu(await rowOf("health"));
    const menu = await screen.findByRole("menu", { name: "More actions" }, firstPage);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    expect(await question()).toHaveTextContent("This will permanently delete “health”.");
    fireEvent.click(within(await question()).getByRole("button", { name: "Delete" }));
    await findToast("Deleted areas/health");
    expect(sent).toEqual([
      { method: "DELETE", path: `/trash/${health.id}`, body: { confirmed: true } },
    ]);
    await waitFor(() =>
      expect(within(screen.getByRole("table", { name: "Trash" })).queryByText("health")).toBeNull(),
    );
  });

  it("deletes a trashed item from its bar, and closes its tab", firstPageTest, async () => {
    const { sent } = serveDeletes({ start: [health] });
    renderNido(`${trashAddress}/${health.id}`);
    const bar = await screen.findByRole("status", { name: "Trash" }, firstPage);
    expect(await screen.findByRole("tab", { name: /Health/ }, firstPage)).toBeInTheDocument();
    const remove = within(bar).getByRole("button", { name: "Delete" });
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
    fireEvent.click(within(await question()).getByRole("button", { name: "Delete" }));
    await findToast("Deleted areas/health");
    expect(sent).toEqual([
      { method: "DELETE", path: `/trash/${health.id}`, body: { confirmed: true } },
    ]);
    await waitFor(() => expect(screen.queryByRole("tab", { name: /Health/ })).toBeNull());
  });

  it(
    "closes the tab open at the item's own address, from the Trash's row",
    firstPageTest,
    async () => {
      const id = demoAnswers.byPath["areas/health"]?.id;
      if (!id) throw new Error("No ID for areas/health.");
      serveDeletes({ start: [health] });
      server.use(
        http.get(`/v1/items/${id}`, () =>
          HttpResponse.json(
            {
              error: {
                code: "item-not-found",
                nestId,
                trash: {
                  entryId: health.id,
                  path: "areas/health",
                  trashedAt: "2026-12-06T09:14:00.000Z",
                  expiresAt: null,
                },
              },
            },
            { status: 404 },
          ),
        ),
      );
      renderNido(`${nest}/p/health-${compactId(id)}`);
      await screen.findByRole("status", { name: "Trash" }, firstPage);
      expect(await screen.findByRole("tab", { name: /Health/ }, firstPage)).toBeInTheDocument();
      // The Trash in a tab of its own.
      fireEvent.click(await screen.findByRole("button", { name: "Trash" }, firstPage), {
        ctrlKey: true,
      });
      expect(await screen.findByRole("tab", { name: /Trash/ }, firstPage)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("tab", { name: /Trash/ }));
      await rowOf("health");
      // Both tabs are open: the item's, in the trash, and the Trash's.
      expect(screen.getByRole("tab", { name: /Health/ })).toBeInTheDocument();
      fireEvent.contextMenu(await rowOf("health"));
      const menu = await screen.findByRole("menu", { name: "More actions" }, firstPage);
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
      fireEvent.click(within(await question()).getByRole("button", { name: "Delete" }));
      await findToast("Deleted areas/health");
      await waitFor(() => expect(screen.queryByRole("tab", { name: /Health/ })).toBeNull());
      expect(screen.getByRole("tab", { name: /Trash/ })).toBeInTheDocument();
    },
  );
});

describe("Empty trash", () => {
  it("asks with the count, then deletes the entries it counted", firstPageTest, async () => {
    const { sent } = serveDeletes({ start: [health, fitness] });
    renderNido(trashAddress);
    await rowOf("health");
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    const dialog = await question();
    expect(dialog).toHaveTextContent("This will permanently delete all 2 items in the trash.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    await findToast("Deleted 2 items from the trash");
    expect(sent).toEqual([
      {
        method: "DELETE",
        path: "/trash",
        body: { confirmed: true, entryIds: [health.id, fitness.id] },
      },
    ]);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Trash is empty" }, firstPage),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Empty trash" })).toBeNull();
  });

  it("under Pages, counts and deletes only what the switch shows", firstPageTest, async () => {
    const notes = entry({
      id: "0193a000-0000-7000-8000-000000000003",
      name: "notes.txt",
      kind: "file",
    });
    const { sent } = serveDeletes({ start: [health, fitness, notes] });
    renderNido(`${trashAddress}?show=pages`);
    await rowOf("health");
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    const dialog = await question();
    expect(dialog).toHaveTextContent(
      "This will permanently delete all 2 items shown under “Pages” in the trash. This includes everything inside any listed folder.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    await findToast("from the trash");
    expect(sent).toEqual([
      {
        method: "DELETE",
        path: "/trash?show=pages",
        body: { confirmed: true, entryIds: [health.id, fitness.id] },
      },
    ]);
  });

  it("refers to the only item when the trash contains one item", firstPageTest, async () => {
    serveDeletes({ start: [health] });
    renderNido(trashAddress);
    await rowOf("health");
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(await question()).toHaveTextContent(
      "This will permanently delete the only item in the trash.",
    );
  });
});
