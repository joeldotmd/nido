import { compactId } from "@nido/core/addresses";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { demoItem } from "../../../../.storybook/demo-items";
import { forgetMoveRuns } from "../move/move-runs";
import { forgetSteps, newestStep } from "../undo/undo-list";
import { deleteSeveralQuestion } from "./several-sentences";
import { moveSeveral } from "./run-several";
import { forgetSeveralQuestions } from "./several-questions";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;

const explorer = () => screen.getByRole("navigation", { name: "Explorer" });
const row = (name: string) => within(explorer()).getByRole("button", { name });
const selected = () =>
  within(explorer())
    .queryAllByRole("button")
    .filter((button) => button.getAttribute("aria-description") === "Selected")
    .map((button) => button.textContent);
async function openExplorer() {
  const router = renderNido(nest);
  const nav = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
  await within(nav).findByRole("button", { name: "resources" }, firstPage);
  return router;
}

const add = (name: string) => fireEvent.click(row(name), { ctrlKey: true });

/** Select all items at the top of the Nest and return their names. */
function selectAll(): (string | null)[] {
  add("archive");
  const last = within(explorer())
    .getAllByRole("button")
    .filter((button) => button.dataset.keysPath)
    .at(-1)!;
  fireEvent.click(last, { shiftKey: true });
  return selected();
}

async function menuOn(name: string, label: string) {
  fireEvent.contextMenu(row(name), { clientX: 10, clientY: 10 });
  return screen.findByRole("menu", { name: label });
}

const pick = (menu: HTMLElement, name: string) =>
  fireEvent.click(within(menu).getByRole("menuitem", { name }));

const says = (text: string) =>
  waitFor(() => {
    const found = screen
      .queryAllByRole("dialog")
      .find((shown) => shown.textContent?.includes(text));
    if (!found) throw new Error(`No message says ${text}.`);
    return found;
  }, firstPage);

/** What the API was asked to change, in order. */
let asked: string[] = [];

/**
 * Reject requests for items in `refused`. For names in `taken`, report a conflict until the request
 * specifies how to resolve it.
 */
function serve({
  refused = [],
  taken = [],
  undoRefused = [],
}: { refused?: string[]; taken?: string[]; undoRefused?: string[] } = {}) {
  const undoes = new Map<string, string>();
  const moves = new Map<string, { from: string; to: string; ran: boolean; blocked: boolean }>();
  server.use(
    http.post("/v1/nests/:nestId/trash", async ({ request }) => {
      const body = await request.json();
      const path = body && typeof body === "object" && "path" in body ? String(body.path) : "";
      asked.push(`trash ${path}`);
      if (refused.includes(path)) {
        return HttpResponse.json({ error: { code: "failed", message: "No." } }, { status: 409 });
      }
      return HttpResponse.json({
        status: "trashed",
        nestId,
        entry: { id: `trash-${path}`, name: path, path, kind: "container" },
      });
    }),
    ...[["moves", "move"] as const, ["copies", "copy"] as const].flatMap(([route, verb]) => [
      http.post(`/v1/nests/:nestId/${route}`, async ({ request }) => {
        const body = await request.json();
        if (!body || typeof body !== "object" || !("from" in body) || !("to" in body)) {
          return HttpResponse.error();
        }
        const from = String(body.from);
        const ifTaken = "ifTaken" in body ? ` ${String(body.ifTaken)}` : "";
        asked.push(`${verb} ${from}${ifTaken}`);
        const id = `${verb}-${moves.size}`;
        const blocked = taken.includes(from) && ifTaken === "";
        const to = body.to === from ? `${from} (2)` : String(body.to);
        moves.set(id, { from, to, ran: false, blocked });
        return HttpResponse.json({ id }, { status: 202 });
      }),
      http.post(`/v1/nests/:nestId/${route}/:id/run`, ({ params }) => {
        const id = String(params.id);
        const move = moves.get(id);
        if (move) move.ran = true;
        return HttpResponse.json({ id }, { status: 202 });
      }),
      http.get(`/v1/nests/:nestId/${route}/:id`, ({ params }) => {
        const id = String(params.id);
        const { from, to, ran, blocked } = moves.get(id)!;
        if (blocked) {
          const conflicts = [{ code: "target-exists", path: to, message: "Taken." }];
          return HttpResponse.json({ id, from, to, state: "blocked", conflicts });
        }
        return HttpResponse.json(
          ran
            ? { id, from, to, state: "complete", links: { updated: 0, files: [], unfixed: [] } }
            : { id, from, to, state: "ready", review: { links: "", files: [], unfixed: [] } },
        );
      }),
    ]),
    http.post("/v1/nests/:nestId/undos", async ({ request }) => {
      const body = await request.json();
      if (!body || typeof body !== "object" || !("id" in body) || !("changeId" in body)) {
        return HttpResponse.error();
      }
      undoes.set(String(body.id), String(body.changeId));
      asked.push(`undo ${String(body.changeId)}`);
      return HttpResponse.json({ id: body.id }, { status: 202 });
    }),
    http.get("/v1/nests/:nestId/undos/:id", ({ params }) => {
      const id = String(params.id);
      if (undoRefused.includes(undoes.get(id) ?? "")) {
        const error = { code: "refused", message: "Not allowed." };
        return HttpResponse.json({ id, state: "failed", error });
      }
      return HttpResponse.json({ id, state: "complete", undid: "", steps: [] });
    }),
    http.get("/v1/nests/:nestId/items/delete-preview", ({ request }) => {
      const path = new URL(request.url).searchParams.get("path") ?? "";
      return HttpResponse.json({
        nestId,
        path,
        name: path,
        kind: "container",
        items: 2,
        versionHistory: null,
      });
    }),
    http.post("/v1/nests/:nestId/items/delete", async ({ request }) => {
      const body = await request.json();
      const path = body && typeof body === "object" && "path" in body ? String(body.path) : "";
      asked.push(`delete ${path}`);
      return HttpResponse.json({ status: "deleted", nestId, path });
    }),
  );
}

beforeEach(() => {
  stubElementSize();
  asked = [];
});

afterEach(() => {
  act(() => toast.close());
  cleanup();
  forgetMoveRuns();
  forgetSteps();
  forgetSeveralQuestions();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("Selecting several items", () => {
  it(
    "selects individual items with Ctrl or ⌘, selects a range with Shift, and clears the selection on a plain click",
    firstPageTest,
    async () => {
      const router = await openExplorer();
      const before = router.state.location.pathname;
      add("archive");
      fireEvent.click(row("inbox"), { metaKey: true });
      expect(selected()).toEqual(["archive", "inbox"]);
      expect(screen.getByText("2 selected")).toBeVisible();
      add("archive");
      expect(selected()).toEqual(["inbox"]);

      add("archive");
      fireEvent.click(row("inbox"), { shiftKey: true });
      expect(selected()).toEqual(["archive", "areas", "code", "inbox"]);
      expect(router.state.location.pathname).toBe(before);

      fireEvent.click(row("resources"));
      expect(selected()).toEqual([]);
      await waitFor(() => expect(router.state.location.pathname).toContain("/resources-"));
    },
  );

  it(
    "adds and removes items by tapping after Select without opening them",
    firstPageTest,
    async () => {
      const router = await openExplorer();
      const before = router.state.location.pathname;
      const tap = (name: string) => {
        fireEvent.pointerDown(row(name), { pointerType: "touch" });
        fireEvent.click(row(name));
      };
      pick(await menuOn("archive", "Actions for archive"), "Select");
      expect(selected()).toEqual(["archive"]);
      tap("areas");
      tap("inbox");
      tap("archive");
      expect(selected()).toEqual(["areas", "inbox"]);
      expect(router.state.location.pathname).toBe(before);
    },
  );

  it("deselects an item when its folder closes", firstPageTest, async () => {
    await openExplorer();
    const arrow = within(explorer()).getByRole("button", { name: "inbox contents" });
    fireEvent.click(arrow);
    await within(explorer()).findByRole("button", { name: "quick-note.md" });
    add("quick-note.md");
    add("archive");
    fireEvent.click(arrow);
    await waitFor(() => expect(selected()).toEqual(["archive"]));
  });

  it(
    "shows five actions for several selected items and clears the selection with Clear selection",
    firstPageTest,
    async () => {
      await openExplorer();
      add("archive");
      const [first] = within(await menuOn("archive", "Actions for archive")).getAllByRole(
        "menuitem",
      );
      expect(first).toHaveAccessibleName("Deselect");
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      add("inbox");
      const menu = await menuOn("inbox", "2 items");
      expect(within(menu).getAllByRole("menuitem")).toHaveLength(5);
      for (const name of ["Move", "Move to trash", "Delete", "Deselect", "Clear selection"]) {
        expect(within(menu).getByRole("menuitem", { name })).toBeDefined();
      }
      pick(menu, "Clear selection");
      expect(selected()).toEqual([]);
    },
  );
});

describe("Shift+click in a list", () => {
  it(
    "allows text selection in the rename field and prevents it across rows",
    firstPageTest,
    async () => {
      serve();
      await openExplorer();
      // `fireEvent` returns `false` when the handler prevents the browser’s default action.
      expect(fireEvent.mouseDown(row("archive"), { shiftKey: true })).toBe(false);
      pick(await menuOn("archive", "Actions for archive"), "Rename");
      const field = await within(explorer()).findByRole("textbox", {}, firstPage);
      expect(fireEvent.mouseDown(field, { shiftKey: true })).toBe(true);
    },
  );
});

describe("Changing several items", () => {
  it(
    "moves items to trash in list order and restores them in reverse order with one Undo",
    firstPageTest,
    async () => {
      serve();
      await openExplorer();
      add("inbox");
      add("archive");
      row("archive").focus();
      fireEvent.keyDown(row("archive"), { key: "Delete", code: "Delete" });
      const message = await says("Moved 2 items to trash");
      expect(asked).toEqual(["trash archive", "trash inbox"]);

      fireEvent.click(within(message).getByRole("button", { name: "Undo" }));
      const back = await says("Restored 2 items");
      expect(asked.slice(2)).toEqual(["undo trash-inbox", "undo trash-archive"]);
      expect(newestStep(nestId, "Undo")).toBeUndefined();
      expect(newestStep(nestId, "Redo")?.parts).toHaveLength(2);
      expect(within(back).getByRole("button", { name: "Redo" })).toBeDefined();
    },
  );

  it(
    "asks the user to check the trash when the connection drops during Move to trash",
    firstPageTest,
    async () => {
      serve();
      server.use(http.post("/v1/nests/:nestId/trash", () => HttpResponse.error()));
      await openExplorer();
      add("archive");
      add("inbox");
      pick(await menuOn("inbox", "2 items"), "Move to trash");
      const message = await says("The connection dropped. Check the trash for “archive”.");
      expect(message).toHaveTextContent("The last item stayed where it was.");
      expect(newestStep(nestId, "Undo")).toBeUndefined();
    },
  );

  it(
    "moves only the selected items to trash and keeps focus on the item just deselected",
    firstPageTest,
    async () => {
      serve();
      await openExplorer();
      add("archive");
      fireEvent.click(row("code"), { shiftKey: true });
      add("areas");
      expect(selected()).toEqual(["archive", "code"]);
      row("areas").focus();
      fireEvent.keyDown(row("areas"), { key: "Delete", code: "Delete" });
      await says("Moved 2 items to trash");
      expect(asked).toEqual(["trash archive", "trash code"]);
      expect(row("areas")).toHaveFocus();
    },
  );

  it(
    "moves the one selected item to trash even when another row has focus",
    firstPageTest,
    async () => {
      serve();
      await openExplorer();
      add("archive");
      row("inbox").focus();
      fireEvent.keyDown(row("inbox"), { key: "Delete", code: "Delete" });
      await says("Moved archive to trash");
      expect(asked).toEqual(["trash archive"]);
    },
  );

  it(
    "shows the restored item, the failed restore, and the skipped item together with Redo",
    firstPageTest,
    async () => {
      serve({ undoRefused: ["trash-areas"] });
      await openExplorer();
      add("archive");
      fireEvent.click(row("code"), { shiftKey: true });
      pick(await menuOn("areas", "3 items"), "Move to trash");
      const moved = await says("Moved 3 items to trash");
      const toasts = vi.spyOn(toast, "add");
      fireEvent.click(within(moved).getByRole("button", { name: "Undo" }));
      const message = await says("Restored code");
      expect(asked.slice(3)).toEqual(["undo trash-code", "undo trash-areas"]);
      expect(message).not.toHaveTextContent("Undo failed");
      expect(message).toHaveTextContent("“areas” couldn’t be restored");
      expect(message).toHaveTextContent("The last item stayed in the trash.");
      expect(within(message).getByRole("button", { name: "Redo" })).toBeDefined();
      expect(toasts).toHaveBeenLastCalledWith(expect.objectContaining({ timeout: 0 }));
      expect(newestStep(nestId, "Undo")?.changeId).toBe("trash-archive");
    },
  );

  it(
    "checks up to four items at once and shows progress before the Delete dialog opens",
    firstPageTest,
    async () => {
      serve();
      let reading = 0;
      let most = 0;
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      server.use(
        http.get("/v1/nests/:nestId/items/delete-preview", async () => {
          reading += 1;
          most = Math.max(most, reading);
          await held;
          reading -= 1;
          // Let the next handler return the preview once the test releases the request.
          return undefined;
        }),
      );
      await openExplorer();
      const names = selectAll();
      expect(names.length).toBeGreaterThan(4);
      fireEvent.keyDown(row(names[0]!), { key: "Delete", code: "Delete", shiftKey: true });
      await says(`Checking ${names.length} items`);
      expect(most).toBe(4);
      expect(screen.queryByRole("dialog", { name: "Delete" })).toBeNull();
      release();
      const question = await screen.findByRole("dialog", { name: "Delete" }, firstPage);
      expect(question).toHaveTextContent(`permanently delete ${names.length} items`);
      expect(most).toBe(4);
      await waitFor(() => expect(screen.queryByText(`Checking ${names.length} items`)).toBeNull());
      expect(asked).toEqual([]);
    },
  );

  it(
    "keeps the newer Delete dialog open when the earlier preview requests finish",
    firstPageTest,
    async () => {
      serve();
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let read = 0;
      server.use(
        http.get("/v1/nests/:nestId/items/delete-preview", async ({ request }) => {
          if (new URL(request.url).searchParams.get("path") === "code") return undefined;
          await held;
          read += 1;
          return undefined;
        }),
      );
      await openExplorer();
      add("archive");
      add("inbox");
      pick(await menuOn("inbox", "2 items"), "Delete");
      pick(await menuOn("code", "Actions for code"), "Delete");
      const question = await screen.findByRole("dialog", { name: "Delete" }, firstPage);
      expect(question).toHaveTextContent("“code”");
      release();
      await waitFor(() => expect(read).toBe(2));
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
      expect(question).toHaveTextContent("“code”");
    },
  );

  it(
    "undoes all three copies together and keeps Replace from overwriting the original in the destination",
    firstPageTest,
    async () => {
      serve({ taken: ["archive", "code/quick-note.md"] });
      await openExplorer();
      const items = ["archive", "inbox/notes.md", "code/quick-note.md"].map((path) => ({
        ...demoItem("inbox"),
        path,
        name: path.split("/").at(-1)!,
      }));
      const nest = { id: nestId, displayName: "Personal" };
      const to = { path: "inbox", seen: null };
      const copying = moveSeveral(new QueryClient(), nest, items, to, null, true);
      const question = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
      fireEvent.click(within(question).getByRole("checkbox"));
      fireEvent.click(within(question).getByRole("button", { name: "Replace" }));
      const landed = await copying;
      expect(asked).toEqual([
        "copy archive",
        "copy archive replace",
        "copy inbox/notes.md",
        "copy code/quick-note.md replace",
      ]);
      expect([...landed.values()]).toEqual([
        "inbox/archive",
        "inbox/notes.md (2)",
        "inbox/quick-note.md",
      ]);
      const message = await says("Copied 3 items to inbox");
      fireEvent.click(within(message).getByRole("button", { name: "Undo" }));
      await says("Moved 3 copies to trash");
      expect(asked.slice(4)).toEqual(["undo copy-3", "undo copy-2", "undo copy-1"]);
    },
  );

  it(
    "asks again after Apply to all if a different file takes the next file’s name",
    firstPageTest,
    async () => {
      serve();
      const started: Record<string, unknown>[] = [];
      const blocked = [true, false, true, false];
      server.use(
        http.post("/v1/nests/:nestId/moves", async ({ request }) => {
          started.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json({ id: String(started.length - 1) }, { status: 202 });
        }),
        http.post("/v1/nests/:nestId/moves/:id/run", ({ params }) =>
          HttpResponse.json({ id: params.id }, { status: 202 }),
        ),
        http.get("/v1/nests/:nestId/moves/:id", ({ params }) => {
          const at = Number(params.id);
          const { from, to } = started[at]!;
          const conflicts = [{ code: "target-exists", path: to, message: "Taken." }];
          const answer = blocked[at]
            ? { state: "blocked", conflicts }
            : { state: "complete", links: { updated: 0, files: [], unfixed: [] } };
          const headers = { "nido-move-count": `now.${at}` };
          return HttpResponse.json({ id: params.id, from, to, ...answer }, { headers });
        }),
      );
      await openExplorer();
      const items = ["archive", "code/quick-note.md"].map((path) => ({
        ...demoItem("inbox"),
        path,
        name: path.split("/").at(-1)!,
      }));
      const to = { path: "inbox", seen: null };
      const shownNest = { id: nestId, displayName: "Personal" };
      // The folder has the second name, so the question offers to answer for it too.
      const { items: shown, ...listing } = demoAnswers.listings.shown["."]!;
      server.use(
        http.get("/v1/nests/:nestId/items", ({ request }) => {
          if (new URL(request.url).searchParams.get("path") !== "inbox") return undefined;
          const inside = { ...shown[0]!, name: "quick-note.md", path: "inbox/quick-note.md" };
          return HttpResponse.json({ ...listing, items: [inside] });
        }),
      );
      const moving = moveSeveral(new QueryClient(), shownNest, items, to, null);
      const question = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
      fireEvent.click(within(question).getByRole("checkbox"));
      fireEvent.click(within(question).getByRole("button", { name: "Replace" }));
      await waitFor(() => expect(started).toHaveLength(3), firstPage);
      const again = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
      fireEvent.click(within(again).getByRole("button", { name: "Replace" }));
      await moving;
      const replace = (path: string, seen: string) =>
        expect.objectContaining({ ifTaken: "replace", taken: path, takenSeen: seen });
      expect(started.slice(1)).toEqual([
        replace("inbox/archive", "now.0"),
        replace("inbox/quick-note.md", "now.0"),
        replace("inbox/quick-note.md", "now.2"),
      ]);
    },
  );

  it("deletes nothing when a preview fails", firstPageTest, async () => {
    serve();
    server.use(
      http.get("/v1/nests/:nestId/items/delete-preview", () =>
        HttpResponse.json({ error: { code: "failed", message: "Not allowed." } }, { status: 409 }),
      ),
    );
    await openExplorer();
    add("archive");
    add("inbox");
    pick(await menuOn("inbox", "2 items"), "Delete");
    expect(await says("Nothing was deleted.")).toHaveTextContent("Not allowed.");
    expect(asked).toEqual([]);
  });

  it(
    "names the item that failed, skips the next item, and offers Undo for the first",
    firstPageTest,
    async () => {
      serve({ refused: ["areas"] });
      await openExplorer();
      add("archive");
      fireEvent.click(row("code"), { shiftKey: true });
      const toasts = vi.spyOn(toast, "add");
      pick(await menuOn("areas", "3 items"), "Move to trash");
      const message = await says("Moved archive to trash");
      // The reason stays until dismissed.
      expect(toasts).toHaveBeenLastCalledWith(expect.objectContaining({ timeout: 0 }));
      expect(message).toHaveTextContent("“areas” couldn’t be moved to trash");
      expect(asked).toEqual(["trash archive", "trash areas"]);
      expect(within(message).getByRole("button", { name: "Undo" })).toBeDefined();
      expect(newestStep(nestId, "Undo")?.changeId).toBe("trash-archive");
    },
  );

  it(
    "applies Keep both to two name conflicts and undoes all three moves together",
    firstPageTest,
    async () => {
      serve({ taken: ["areas", "code"] });
      // The folder already has both names.
      const { items, ...listing } = demoAnswers.listings.shown["."]!;
      server.use(
        http.get("/v1/nests/:nestId/items", ({ request }) => {
          if (new URL(request.url).searchParams.get("path") !== "resources") return undefined;
          const inside = items
            .filter(({ name }) => name === "areas" || name === "code")
            .map((item) => ({ ...item, path: `resources/${item.name}` }));
          return HttpResponse.json({ ...listing, items: inside });
        }),
      );
      await openExplorer();
      add("archive");
      fireEvent.click(row("code"), { shiftKey: true });
      pick(await menuOn("areas", "3 items"), "Move");
      const dialog = await screen.findByRole("dialog", { name: "Move" });
      expect(within(dialog).queryByRole("textbox", { name: "Name" })).toBeNull();
      expect(within(dialog).getByRole("button", { name: "Move" })).toBeDisabled();
      fireEvent.click(await within(dialog).findByRole("button", { name: "resources" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Move" }));

      const question = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
      fireEvent.click(
        within(question).getByRole("checkbox", { name: "Apply to both name conflicts" }),
      );
      fireEvent.click(within(question).getByRole("button", { name: "Keep both" }));
      const message = await says("Moved 3 items to resources");
      expect(asked).toEqual([
        "move archive",
        "move areas",
        "move areas keep-both",
        "move code keep-both",
      ]);
      fireEvent.click(within(message).getByRole("button", { name: "Undo" }));
      await says("Moved 3 items to Personal");
    },
  );

  it("shows the count before permanent deletion and offers no Undo", firstPageTest, async () => {
    serve();
    await openExplorer();
    add("archive");
    add("inbox");
    pick(await menuOn("inbox", "2 items"), "Delete");
    const question = await screen.findByRole("dialog", { name: "Delete" }, firstPage);
    expect(question).toHaveTextContent("permanently delete 2 items");
    expect(asked).toEqual([]);
    fireEvent.click(within(question).getByRole("button", { name: "Delete" }));
    await says("Deleted 2 items");
    expect(asked).toEqual(["delete archive", "delete inbox"]);
    expect(newestStep(nestId, "Undo")).toBeUndefined();
  });

  it("lists three paths and counts the rest when many items keep their version history", () => {
    const item = { kind: "file", items: null } as const;
    const files = Array.from({ length: 30 }, (_, index) => ({
      ...item,
      path: `work/${index}.txt`,
      name: `${index}.txt`,
      versionHistory: "kept" as const,
    }));
    const repo = {
      ...item,
      path: "work/repo",
      name: "repo",
      versionHistory: "deleted-too",
    } as const;
    expect(deleteSeveralQuestion([repo, ...files])).toBe(
      "This will permanently delete 31 items. The version history for `work/repo` will also be deleted. You can still find earlier versions of `work/0.txt`, `work/1.txt`, `work/2.txt`, and 27 more items in this Nest’s version history.",
    );
  });

  it("names the paths when only some items keep their version history", () => {
    const item = { kind: "file", items: null } as const;
    expect(
      deleteSeveralQuestion([
        { ...item, path: "work/archive", name: "archive", versionHistory: "deleted-too" },
        { ...item, path: "notes.txt", name: "notes.txt", versionHistory: "kept" },
      ]),
    ).toBe(
      "This will permanently delete 2 items. The version history for `work/archive` will also be deleted. You can still find earlier versions of `notes.txt` in this Nest’s version history.",
    );
  });
});
