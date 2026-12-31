import { compactId } from "@nido/core/addresses";
import type { ApiErrorBody } from "@nido/core/content-contract";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { forgetLine, inLine } from "../move/change-line";
import { UNDO_TOAST_MS } from "../undo/undo-button";
import { forgetPresses } from "../undo/undo-keys";
import { forgetSteps, newestStep } from "../undo/undo-list";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;
const entryId = "0193a5b0-0000-7000-8000-000000000001";
const entry = { id: entryId, name: "resources", path: "resources", kind: "container" };

/**
 * `press` answers the request to move an item to trash, and `ended` supplies the undo result. A
 * direct restore puts the item back at its original path.
 */
function serveTrash(
  press: () => Response = () => HttpResponse.json(trashed()),
  ended: object = { state: "complete", undid: entryId, steps: [] },
) {
  const sent: { to: string; body: unknown }[] = [];
  server.use(
    http.post("/v1/nests/:nestId/trash", async ({ request }) => {
      sent.push({ to: "trash", body: await request.json() });
      return press();
    }),
    http.post("/v1/nests/:nestId/undos", async ({ request }) => {
      const { changeId, id } = (await request.json()) as { changeId: string; id: string };
      sent.push({ to: `undo ${changeId}`, body: {} });
      return HttpResponse.json({ id }, { status: 202 });
    }),
    http.get("/v1/nests/:nestId/undos/:id", ({ params }) =>
      HttpResponse.json({ id: params.id, ...ended }),
    ),
    http.post("/v1/nests/:nestId/trash/:entryId/restore", async ({ request, params }) => {
      sent.push({ to: `restore ${String(params.entryId)}`, body: await request.json() });
      return HttpResponse.json({
        status: "restored",
        nestId,
        entryId: params.entryId,
        path: "resources",
        beside: false,
        replaced: null,
        changeId: "restore-1",
      });
    }),
  );
  return { sent };
}

const trashed = () => ({ status: "trashed", nestId, entry });

async function openMenuOn(name: string) {
  const explorer = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
  fireEvent.contextMenu(await within(explorer).findByRole("button", { name }, firstPage), {
    clientX: 10,
    clientY: 10,
  });
  return screen.findByRole("menu", { name: `Actions for ${name}` });
}

const findToast = (text: string) =>
  waitFor(() => {
    const found = within(document.body)
      .queryAllByRole("dialog")
      .find((shown) => shown.textContent?.includes(text));
    if (!found) throw new Error(`No toast says ${text}.`);
    return found;
  }, firstPage);

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  forgetLine();
  forgetPresses();
  forgetSteps();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("Move to trash", () => {
  it("ends the item's menu, in red, before Delete", firstPageTest, async () => {
    renderNido(nest);
    const menu = await openMenuOn("resources");
    const rows = within(menu).getAllByRole("menuitem");
    const [moveToTrash, remove] = rows.slice(-2);
    expect(moveToTrash).toHaveAccessibleName("Move to trash");
    expect(moveToTrash).toHaveAttribute("data-variant", "destructive");
    expect(remove).toHaveAccessibleName("Delete");
  });

  it("moves the item at once and offers Undo", firstPageTest, async () => {
    const add = vi.spyOn(toast, "add");
    const { sent } = serveTrash();
    renderNido(nest);
    fireEvent.click(
      within(await openMenuOn("resources")).getByRole("menuitem", { name: "Move to trash" }),
    );
    const moved = await findToast("Moved resources to trash");
    expect(sent).toEqual([{ to: "trash", body: { path: "resources", seen: "demo.0" } }]);
    // No question first, and the message stays longer than the others.
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ timeout: UNDO_TOAST_MS }));
    expect(UNDO_TOAST_MS).toBe(10_000);

    fireEvent.click(within(moved).getByRole("button", { name: "Undo" }));
    // Restoring the item undid the move to trash, so Redo should put it back in the trash.
    const back = await findToast("Restored resources");
    expect(within(back).getByRole("button", { name: "Redo" })).toBeDefined();
    expect(sent.at(-1)).toEqual({ to: `undo ${entryId}`, body: {} });
  });

  it(
    "waits for the earlier move to finish before sending the request to move an item to trash",
    firstPageTest,
    async () => {
      const { sent } = serveTrash();
      renderNido(nest);
      const menu = await openMenuOn("resources");
      let finish = () => {};
      void inLine(nestId, () => new Promise<void>((resolve) => (finish = resolve)));
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Move to trash" }));
      await new Promise((done) => setTimeout(done, 50));
      expect(sent).toEqual([]);
      finish();
      await findToast("Moved resources to trash");
      expect(sent).toHaveLength(1);
    },
  );

  it(
    "restores the item when Ctrl+Z is pressed before the queued move to trash starts",
    firstPageTest,
    async () => {
      const { sent } = serveTrash();
      renderNido(nest);
      const menu = await openMenuOn("resources");
      let finish = () => {};
      // Mark the earlier change as an undo so the shortcut expects only one new history entry for
      // the move to trash.
      void inLine(nestId, () => new Promise<void>((resolve) => (finish = resolve)), true);
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Move to trash" }));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
      finish();
      await findToast("Restored resources");
      expect(sent.map(({ to }) => to)).toEqual(["trash", `undo ${entryId}`]);
      expect(newestStep(nestId, "Undo")).toBeUndefined();
    },
  );

  it(
    "adds the move to trash to the history without a toast after the user leaves the Nest",
    firstPageTest,
    async () => {
      serveTrash();
      renderNido(nest);
      const menu = await openMenuOn("resources");
      let finish = () => {};
      void inLine(nestId, () => new Promise<void>((resolve) => (finish = resolve)));
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Move to trash" }));
      const add = vi.spyOn(toast, "add");
      cleanup();
      finish();
      await waitFor(() => expect(newestStep(nestId, "Undo")?.changeId).toBe(entryId));
      expect(add).not.toHaveBeenCalled();
    },
  );

  it("offers Keep both when Undo finds the original name taken", firstPageTest, async () => {
    const error = { code: "refused", cause: "name-taken" };
    const { sent } = serveTrash(undefined, { state: "failed", error });
    server.use(
      http.post("/v1/nests/:nestId/trash/:entryId/restore", () =>
        HttpResponse.json({ error: { code: "name-taken", message: "Taken." } }, { status: 409 }),
      ),
    );
    renderNido(nest);
    fireEvent.click(
      within(await openMenuOn("resources")).getByRole("menuitem", { name: "Move to trash" }),
    );
    const moved = await findToast("Moved resources to trash");
    fireEvent.click(within(moved).getByRole("button", { name: "Undo" }));
    const asked = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
    expect(within(asked).getByRole("button", { name: "Keep both" })).toBeDefined();
    expect(sent.at(-1)).toEqual({ to: `undo ${entryId}`, body: {} });
  });

  it("says why when Core refuses, until it's closed", firstPageTest, async () => {
    const add = vi.spyOn(toast, "add");
    serveTrash(() =>
      HttpResponse.json(
        {
          error: {
            code: "other-drive",
            message: "Unable to move `resources` to trash: it's on another drive.",
            refusal: { action: "trash", path: "resources" },
          },
        },
        { status: 409 },
      ),
    );
    renderNido(nest);
    fireEvent.click(
      within(await openMenuOn("resources")).getByRole("menuitem", { name: "Move to trash" }),
    );
    const said = await findToast(
      "You can't move resources to trash because it's on another drive.",
    );
    expect(within(said).queryByRole("button", { name: "Undo" })).toBeNull();
    // It stays, as a failed restore's sentence does: only a toast that stays has Close.
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ timeout: 0 }));
    const close = said.querySelector<HTMLElement>('[data-slot="toast-close"]');
    if (!close) throw new Error("The toast has no Close.");
    fireEvent.click(close);
    await waitFor(() =>
      expect(
        within(document.body)
          .queryAllByRole("dialog")
          .some((shown) => shown.textContent?.includes("on another drive")),
      ).toBe(false),
    );
  });

  it("moves a focused row's item on its key, without asking", firstPageTest, async () => {
    const { sent } = serveTrash();
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
    const row = await within(explorer).findByRole("button", { name: "resources" }, firstPage);
    row.focus();
    const key = fireEvent.keyDown(row, { code: "Delete", key: "Delete" });
    expect(key).toBe(false);
    await findToast("Moved resources to trash");
    expect(sent).toEqual([{ to: "trash", body: { path: "resources", seen: "demo.0" } }]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("moves the item on the key its open menu shows, as a click does", firstPageTest, async () => {
    const { sent } = serveTrash();
    renderNido(nest);
    const menu = await openMenuOn("resources");
    const key = fireEvent.keyDown(menu, { code: "Delete", key: "Delete" });
    expect(key).toBe(false);
    await findToast("Moved resources to trash");
    expect(sent).toEqual([{ to: "trash", body: { path: "resources", seen: "demo.0" } }]);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("moves a focused Contents item on its key", firstPageTest, async () => {
    const { sent } = serveTrash();
    renderNido(nest);
    const panel = () => document.getElementById("workspace-tabpanel")!;
    await waitFor(() => expect(panel()).toBeInTheDocument(), firstPage);
    const link = await within(panel()).findByRole("link", { name: "resources" }, firstPage);
    fireEvent.keyDown(link, { code: "Delete", key: "Delete" });
    await findToast("Moved resources to trash");
    expect(sent).toEqual([{ to: "trash", body: { path: "resources", seen: "demo.0" } }]);
  });

  it(
    "leaves the key alone with other modifiers, and on what's inside the item",
    firstPageTest,
    async () => {
      const { sent } = serveTrash();
      renderNido(nest);
      const explorer = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
      const row = await within(explorer).findByRole("button", { name: "resources" }, firstPage);
      expect(fireEvent.keyDown(row, { code: "Delete", key: "Delete", ctrlKey: true })).toBe(true);
      expect(fireEvent.keyDown(row, { code: "Backspace", key: "Backspace" })).toBe(true);
      const inside = document.createElement("input");
      row.append(inside);
      expect(fireEvent.keyDown(inside, { code: "Delete", key: "Delete" })).toBe(true);
      inside.remove();
      await new Promise((done) => setTimeout(done, 50));
      expect(sent).toEqual([]);
    },
  );

  it(
    "puts a tab open on the item under the red bar, and Undo takes it away",
    firstPageTest,
    async () => {
      const id = demoAnswers.byPath["areas/health"]?.id;
      if (!id) throw new Error("No ID for areas/health.");
      const health = { id: entryId, name: "health", path: "areas/health", kind: "page" };
      // The item reads as in the trash from when it's moved there until it's restored.
      let inTrash = false;
      server.use(
        http.post("/v1/nests/:nestId/trash", () => {
          inTrash = true;
          return HttpResponse.json({ status: "trashed", nestId, entry: health });
        }),
        http.post("/v1/nests/:nestId/undos", async ({ request }) => {
          inTrash = false;
          const { id: undoId } = (await request.json()) as { id: string };
          return HttpResponse.json({ id: undoId }, { status: 202 });
        }),
        http.get("/v1/nests/:nestId/undos/:id", ({ params }) =>
          HttpResponse.json({ id: params.id, state: "complete", undid: entryId, steps: [] }),
        ),
        http.get("/v1/nests/:nestId/trash", () =>
          HttpResponse.json({ nestId, entries: inTrash ? [{ ...health, damaged: false }] : [] }),
        ),
        http.get(`/v1/items/${id}`, () =>
          inTrash
            ? HttpResponse.json<ApiErrorBody>(
                {
                  error: {
                    code: "item-not-found",
                    nestId,
                    trash: {
                      entryId,
                      path: "areas/health",
                      trashedAt: "2026-12-06T09:14:00.000Z",
                      expiresAt: null,
                    },
                  },
                },
                { status: 404 },
              )
            : undefined,
        ),
      );
      renderNido(`${nest}/p/health-${compactId(id)}`);
      fireEvent.click(await screen.findByRole("button", { name: "More actions" }, firstPage));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Move to trash" }, firstPage));

      const bar = await screen.findByRole("status", { name: "Trash" }, firstPage);
      expect(bar).toHaveTextContent("This item is in the trash.");
      const moved = await findToast("Moved areas/health to trash");
      fireEvent.click(within(moved).getByRole("button", { name: "Undo" }));
      await findToast("Restored areas/health");
      await waitFor(
        () => expect(screen.queryByRole("status", { name: "Trash" })).toBeNull(),
        firstPage,
      );
    },
  );
});
