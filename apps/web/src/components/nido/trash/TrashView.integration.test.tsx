import { compactId } from "@nido/core/addresses";
import type { TrashListItem, TrashRefusal } from "@nido/core/content-contract";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;
const trashAddress = `${nest}/trash`;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** 12 days and 4 hours from now: "13d" rounded up, read as "13 days". */
const in13Days = () => new Date(Date.now() + 12 * DAY + 4 * HOUR).toISOString();

const entry = (fields: Partial<TrashListItem> & Pick<TrashListItem, "id" | "name">) =>
  ({
    path: `inbox/${fields.name}`,
    kind: "file",
    role: null,
    chat: null,
    trashedAt: "2026-12-06T09:14:00.000Z",
    expiresAt: in13Days(),
    size: 184_000,
    items: null,
    pages: 0,
    projects: 0,
    damaged: false,
    ...fields,
  }) satisfies TrashListItem;

const boardingPass = entry({ id: "e1", name: "boarding-pass.pdf" });
const receipts = entry({
  id: "e2",
  name: "receipts",
  kind: "container",
  size: 3_100_000,
  items: 4,
});
const damaged = entry({
  id: "e3",
  name: "lost.txt",
  path: null,
  trashedAt: null,
  expiresAt: null,
  damaged: true,
});

/** The trash answers `entries`, read again after each change; restores answer through `press`. */
function serveTrash(
  start: TrashListItem[],
  press: (body: { ifTaken?: string }, id: string) => Response | Promise<Response>,
  retention: unknown = "30-days",
) {
  let entries = start;
  const sent: { id: string; body: { ifTaken?: string } }[] = [];
  server.use(
    http.get("/v1/nests/:nestId/trash", () => HttpResponse.json({ nestId, retention, entries })),
    http.post("/v1/nests/:nestId/trash/:entryId/restore", async ({ request, params }) => {
      const json: unknown = await request.json();
      const ifTaken =
        typeof json === "object" && json !== null && "ifTaken" in json
          ? String(json.ifTaken)
          : undefined;
      const body = ifTaken === undefined ? {} : { ifTaken };
      const id = String(params.entryId);
      sent.push({ id, body });
      const answer = await press(body, id);
      if (answer.ok) entries = entries.filter((item) => item.id !== id);
      return answer;
    }),
  );
  return { sent };
}

const restored = (
  id: string,
  path: string,
  beside = false,
  replaced: unknown = null,
  changeId: string | null = `restore-${id}`,
) =>
  HttpResponse.json({ status: "restored", nestId, entryId: id, path, beside, replaced, changeId });
const failure = (status: number, code: string, message: string, refusal?: TrashRefusal) =>
  HttpResponse.json({ error: { code, message, refusal } }, { status });

const table = () => screen.findByRole("table", { name: "Trash" }, firstPage);
// Waits past the placeholder rows for the entry's own row.
const rowOf = async (name: string) => {
  await table();
  return waitFor(() => {
    const found = within(screen.getByRole("table", { name: "Trash" }))
      .getAllByRole("row")
      .find((row) => row.textContent?.includes(name));
    if (!found) throw new Error(`No row for ${name}.`);
    return found;
  }, firstPage);
};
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
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("the Trash", () => {
  it("lists what's in it, with a damaged entry's unknowns", firstPageTest, async () => {
    serveTrash([boardingPass, receipts, damaged], () => new Response(null, { status: 500 }));
    renderNido(trashAddress);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Trash" }, firstPage),
    ).toBeVisible();
    const headers = within(await table())
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(headers).toEqual([
      "Name",
      "Original location",
      "Moved to trash",
      "Time left",
      "Size",
      "",
    ]);
    expect(
      screen.getByText("Items are deleted permanently after 30 days in the trash."),
    ).toBeVisible();

    const lost = await rowOf("lost.txt");
    expect(within(lost).getByText("Unknown")).toBeInTheDocument();
    expect(within(lost).getAllByText("—")).toHaveLength(2);
    // The time left shows short, and a screen reader hears it in words.
    const pass = await rowOf("boarding-pass.pdf");
    expect(within(pass).getByText("13d")).toHaveAttribute("aria-hidden");
    expect(within(pass).getByText("13 days")).toHaveClass("sr-only");
    expect(within(await rowOf("receipts")).getByText("inbox")).toBeInTheDocument();
    // The name opens the trashed item, in a tab on its entry.
    expect(within(await rowOf("receipts")).getByRole("link", { name: "receipts" })).toHaveAttribute(
      "href",
      `${trashAddress}/e2`,
    );

    // Each Restore shows "Restore" and says which item to a screen reader.
    for (const name of ["boarding-pass.pdf", "receipts", "lost.txt"]) {
      const restore = within(await rowOf(name)).getByRole("button", { name: `Restore ${name}` });
      expect(restore.textContent).toBe("Restore");
    }
  });

  it("leaves out Time left and says items stay, with Never", firstPageTest, async () => {
    serveTrash([boardingPass], () => new Response(null, { status: 500 }), "never");
    renderNido(trashAddress);
    const headers = within(await table())
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(headers).toEqual(["Name", "Original location", "Moved to trash", "Size", ""]);
    expect(
      screen.getByText("Items stay in the trash until you restore or permanently delete them."),
    ).toBeVisible();
    expect(within(await rowOf("boarding-pass.pdf")).queryByText("13d")).toBeNull();
  });

  it("names a custom time in the first line", firstPageTest, async () => {
    serveTrash([boardingPass], () => new Response(null, { status: 500 }), {
      amount: 12,
      unit: "hours",
    });
    renderNido(trashAddress);
    await table();
    expect(
      await screen.findByText("Items are deleted permanently after 12 hours in the trash."),
    ).toBeVisible();
  });

  it("says it's empty", firstPageTest, async () => {
    renderNido(trashAddress);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Trash is empty" }, firstPage),
    ).toBeVisible();
    expect(screen.getByText("Items you move to trash show up here.")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/Items are deleted permanently/)).toBeNull();
  });

  it("shows how to repair a damaged trash folder", firstPageTest, async () => {
    server.use(
      http.get("/v1/nests/:nestId/trash", () =>
        failure(
          409,
          "trash-damaged",
          "Unable to list trash: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
          { action: "list", path: null },
        ),
      ),
    );
    renderNido(trashAddress);
    const alert = await screen.findByRole("alert", undefined, firstPage);
    expect(alert).toHaveTextContent(
      "The trash can't be used because .nido/trash isn't a folder. Check the file or link there before removing it.",
    );
    expect(alert).not.toHaveTextContent("Unable to");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("restores a row and says where it went", firstPageTest, async () => {
    const { sent } = serveTrash([boardingPass, receipts], (_, id) =>
      restored(id, "inbox/boarding-pass.pdf"),
    );
    renderNido(trashAddress);
    fireEvent.click(
      within(await rowOf("boarding-pass.pdf")).getByRole("button", {
        name: "Restore boarding-pass.pdf",
      }),
    );
    expect(await findToast("Restored inbox/boarding-pass.pdf")).toBeInTheDocument();
    await waitFor(async () =>
      expect(within(await table()).queryByText("boarding-pass.pdf")).toBeNull(),
    );
    expect(sent).toEqual([{ id: "e1", body: {} }]);
  });

  it(
    "restores from the row's right-click menu, which has Open in new tab, Restore and Delete",
    firstPageTest,
    async () => {
      const { sent } = serveTrash([boardingPass], (_, id) =>
        restored(id, "inbox/boarding-pass.pdf"),
      );
      renderNido(trashAddress);
      fireEvent.contextMenu(await rowOf("boarding-pass.pdf"));
      const menu = await screen.findByRole("menu", { name: "More actions" }, firstPage);
      const items = within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent);
      expect(items).toEqual(["Open in new tab", "Restore", "Delete"]);
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Restore" }));
      await findToast("Restored inbox/boarding-pass.pdf");
      expect(sent).toEqual([{ id: "e1", body: {} }]);
    },
  );

  it("restores a damaged entry with its ID", firstPageTest, async () => {
    const { sent } = serveTrash([damaged], (_, id) => restored(id, "lost.txt"));
    renderNido(trashAddress);
    fireEvent.click(
      within(await rowOf("lost.txt")).getByRole("button", { name: "Restore lost.txt" }),
    );
    await findToast("Restored lost.txt");
    expect(sent).toEqual([{ id: "e3", body: {} }]);
  });

  it("titles the question for a Page, and cancels", firstPageTest, async () => {
    const notes = entry({ id: "e4", name: "old-notes", path: "archive/old-notes", kind: "page" });
    const { sent } = serveTrash([notes], () =>
      failure(409, "name-taken", "Unable to restore `archive/old-notes`: the name is taken."),
    );
    renderNido(trashAddress);
    const button = within(await rowOf("old-notes")).getByRole("button", {
      name: "Restore old-notes",
    });
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
    expect(dialog).toHaveTextContent(
      "An item named “old-notes” already exists in archive. Replace moves the existing item to trash.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(button).toBeEnabled());
    expect(sent).toEqual([{ id: "e4", body: {} }]);
  });

  it("asks when the name is taken, and keeps both", firstPageTest, async () => {
    const { sent } = serveTrash([receipts], (body, id) =>
      body.ifTaken === "keep-both"
        ? restored(id, "inbox/receipts (restored)", true)
        : failure(409, "name-taken", "Unable to restore `inbox/receipts`: the name is taken."),
    );
    renderNido(trashAddress);
    fireEvent.click(
      within(await rowOf("receipts")).getByRole("button", { name: "Restore receipts" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
    expect(dialog).toHaveTextContent(
      "An item named “receipts” already exists in inbox. Replace moves the existing item to trash.",
    );
    const buttons = within(dialog)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(buttons).toEqual(["Keep both", "Replace", "Cancel"]);
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole("button", { name: "Keep both" }));
    expect(await findToast("Restored as inbox/receipts (restored)")).toBeInTheDocument();
    expect(sent.map((one) => one.body)).toEqual([{}, { ifTaken: "keep-both" }]);
  });

  it("sends Replace, and nothing on Cancel", firstPageTest, async () => {
    // The item that was in the way, now in the trash.
    const replaced = { id: "e9", name: "boarding-pass.pdf", path: "inbox/boarding-pass.pdf" };
    const { sent } = serveTrash([boardingPass], (body, id) =>
      body.ifTaken === "replace"
        ? restored(id, "inbox/boarding-pass.pdf", false, { ...replaced, kind: "file" })
        : failure(409, "name-taken", "taken"),
    );
    renderNido(trashAddress);
    const restore = async () =>
      fireEvent.click(
        within(await rowOf("boarding-pass.pdf")).getByRole("button", {
          name: "Restore boarding-pass.pdf",
        }),
      );
    await restore();
    let dialog = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Name already taken" })).toBeNull(),
    );
    expect(sent.map((one) => one.body)).toEqual([{}]);

    await restore();
    dialog = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
    const restoredToast = await findToast("Restored inbox/boarding-pass.pdf");
    expect(sent.map((one) => one.body)).toEqual([{}, {}, { ifTaken: "replace" }]);
    // Undo on the restore message covers both items, so the replaced item needs no separate button.
    expect(within(restoredToast).getByRole("button", { name: "Undo" })).toBeDefined();
    const movedToast = await findToast("Moved inbox/boarding-pass.pdf to trash");
    expect(within(movedToast).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it(
    "asks again if a different item has the name when the user chooses Replace",
    firstPageTest,
    async () => {
      serveTrash([boardingPass], () => new Response(null, { status: 500 }));
      const sent: unknown[] = [];
      server.use(
        http.post("/v1/nests/:nestId/trash/:entryId/restore", async ({ request }) => {
          sent.push(await request.json());
          if (sent.length === 3) return restored("e1", "inbox/boarding-pass.pdf");
          return HttpResponse.json(
            { error: { code: "name-taken", message: "taken" } },
            { status: 409, headers: { "nido-move-count": `now.${sent.length}` } },
          );
        }),
      );
      renderNido(trashAddress);
      fireEvent.click(
        within(await rowOf("boarding-pass.pdf")).getByRole("button", {
          name: "Restore boarding-pass.pdf",
        }),
      );
      for (const answers of [1, 2]) {
        await waitFor(() => expect(sent).toHaveLength(answers), firstPage);
        const dialog = await screen.findByRole("dialog", { name: "Name already taken" }, firstPage);
        fireEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
      }
      await findToast("Restored inbox/boarding-pass.pdf");
      expect(sent).toEqual([
        {},
        { ifTaken: "replace", takenSeen: "now.1" },
        { ifTaken: "replace", takenSeen: "now.2" },
      ]);
    },
  );

  it("returns a restored item to the trash and offers Redo", firstPageTest, async () => {
    serveTrash([boardingPass], (_, id) => restored(id, "inbox/boarding-pass.pdf"));
    const undos: unknown[] = [];
    server.use(
      http.post("/v1/nests/:nestId/undos", async ({ request }) => {
        undos.push(await request.json());
        return HttpResponse.json({ id: "undo-1" }, { status: 202 });
      }),
      http.get("/v1/nests/:nestId/undos/:id", () =>
        HttpResponse.json({ id: "undo-1", state: "complete", undid: "restore-e1", steps: [] }),
      ),
    );
    renderNido(trashAddress);
    fireEvent.click(
      within(await rowOf("boarding-pass.pdf")).getByRole("button", {
        name: "Restore boarding-pass.pdf",
      }),
    );
    const shown = await findToast("Restored inbox/boarding-pass.pdf");
    fireEvent.click(within(shown).getByRole("button", { name: "Undo" }));
    const undone = await findToast("Moved inbox/boarding-pass.pdf to trash");
    expect(within(undone).getByRole("button", { name: "Redo" })).toBeDefined();
    expect(undos).toEqual([{ changeId: "restore-e1", id: expect.any(String) }]);
  });

  it("omits Undo when the restore record couldn’t be saved", firstPageTest, async () => {
    serveTrash([boardingPass], (_, id) =>
      restored(id, "inbox/boarding-pass.pdf", false, null, null),
    );
    renderNido(trashAddress);
    fireEvent.click(
      within(await rowOf("boarding-pass.pdf")).getByRole("button", {
        name: "Restore boarding-pass.pdf",
      }),
    );
    const shown = await findToast("Restored inbox/boarding-pass.pdf");
    expect(within(shown).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("asks about two taken names in turn", firstPageTest, async () => {
    const { sent } = serveTrash([boardingPass, receipts], async (body, id) => {
      if (body.ifTaken === "keep-both") return restored(id, `inbox/${id} (restored)`, true);
      // Both answers come late, so both restores wait on a question at once.
      await new Promise((resolve) => setTimeout(resolve, 150));
      return failure(409, "name-taken", "taken");
    });
    renderNido(trashAddress);
    const restoreIn = async (name: string) =>
      within(await rowOf(name)).getByRole("button", { name: `Restore ${name}` });
    fireEvent.click(await restoreIn("boarding-pass.pdf"));
    fireEvent.click(await restoreIn("receipts"));

    const findQuestion = () =>
      waitFor(() => {
        const shown = screen
          .queryAllByRole("dialog")
          .find((one) => one.textContent?.includes("Name already taken"));
        if (!shown) throw new Error("No question.");
        return shown;
      }, firstPage);
    const first = await findQuestion();
    const cancelled = first.textContent?.includes("“receipts”") ? "receipts" : "boarding-pass.pdf";
    fireEvent.click(within(first).getByRole("button", { name: "Cancel" }));

    // The other restore asks next, instead of being dropped.
    const second = await findQuestion();
    expect(second.textContent?.includes("“receipts”")).toBe(cancelled !== "receipts");
    fireEvent.click(within(second).getByRole("button", { name: "Keep both" }));
    await findToast("Restored as inbox/");
    expect(sent.filter((one) => one.body.ifTaken === "keep-both")).toHaveLength(1);
    await waitFor(async () => expect(await restoreIn(cancelled)).toBeEnabled(), firstPage);
  });

  it("keeps the row and the API's sentence when a restore fails", firstPageTest, async () => {
    serveTrash([boardingPass], () =>
      failure(
        500,
        "restore-failed",
        "Unable to restore `inbox/boarding-pass.pdf`: the system doesn't allow it.",
      ),
    );
    renderNido(trashAddress);
    const button = within(await rowOf("boarding-pass.pdf")).getByRole("button", {
      name: "Restore boarding-pass.pdf",
    });
    fireEvent.click(button);
    expect(
      await findToast("Unable to restore inbox/boarding-pass.pdf: the system doesn't allow it."),
    ).toBeInTheDocument();
    await waitFor(() => expect(button).toBeEnabled());
    expect(await rowOf("boarding-pass.pdf")).toBeInTheDocument();
  });

  it("reads the list again when the entry is gone", firstPageTest, async () => {
    let reads = 0;
    server.use(
      http.get("/v1/nests/:nestId/trash", () => {
        reads += 1;
        return HttpResponse.json({
          nestId,
          retention: "30-days",
          entries: reads === 1 ? [boardingPass] : [],
        });
      }),
      http.post("/v1/nests/:nestId/trash/:entryId/restore", () =>
        failure(404, "not-in-trash", "Unable to restore: it isn't in the trash anymore."),
      ),
    );
    renderNido(trashAddress);
    fireEvent.click(
      within(await rowOf("boarding-pass.pdf")).getByRole("button", {
        name: "Restore boarding-pass.pdf",
      }),
    );
    await findToast("Unable to restore: it isn't in the trash anymore.");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Trash is empty" }, firstPage),
    ).toBeVisible();
  });
});

describe("Explorer's Trash row", () => {
  it("opens the one Trash tab and is current while it shows", firstPageTest, async () => {
    const router = renderNido(nest);
    const row = await screen.findByRole("button", { name: "Trash" }, firstPage);
    expect(row).not.toHaveAttribute("aria-current");
    fireEvent.click(row);
    await waitFor(() => expect(router.state.location.pathname).toBe(trashAddress));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Trash" })).toHaveAttribute("aria-current", "page"),
    );
    expect(await screen.findByRole("tab", { name: /Trash/ }, firstPage)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Trash" }));
    expect(screen.getAllByRole("tab", { name: /Trash/ })).toHaveLength(1);
  });
});

const draftLetter = entry({ id: "e4", name: "draft-letter", kind: "page" });
const garden = entry({
  id: "e5",
  name: "garden",
  path: "projects/garden",
  kind: "page",
  role: "project",
});
const notes = entry({ id: "e6", name: "notes", kind: "container", items: 3, pages: 2 });
const pressed = (name: string) =>
  within(screen.getByRole("group", { name: "Filter trashed items" })).getByRole("button", { name });
const rowNames = () =>
  within(screen.getByRole("table", { name: "Trash" }))
    .getAllByRole("link")
    .map((link) => link.textContent);

describe("the Trash's switch", () => {
  it("shows what each list's Trash holds", firstPageTest, async () => {
    serveTrash([boardingPass, draftLetter, garden, notes, receipts], () => new Response(null));
    const router = renderNido(`${trashAddress}?show=pages`);
    await rowOf("garden");
    expect(rowNames()).toEqual(["draft-letter", "garden", "notes"]);
    expect(pressed("Pages")).toHaveAttribute("aria-pressed", "true");
    expect(pressed("All")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(pressed("Projects"));
    await waitFor(() => expect(rowNames()).toEqual(["garden"]));
    expect(router.state.location.search).toEqual({ show: "projects" });

    fireEvent.click(pressed("All"));
    await waitFor(() =>
      expect(rowNames()).toEqual([
        "boarding-pass.pdf",
        "draft-letter",
        "garden",
        "notes",
        "receipts",
      ]),
    );
    expect(router.state.location.search).toEqual({});
    expect(screen.getAllByRole("tab", { name: /Trash/ })).toHaveLength(1);
  });

  it("names the list when it has nothing in the trash, and stays", firstPageTest, async () => {
    serveTrash([boardingPass], () => new Response(null));
    renderNido(`${trashAddress}?show=projects`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "No projects in the trash" }, firstPage),
    ).toBeVisible();
    expect(screen.getByText("Projects you move to trash show up here.")).toBeVisible();

    fireEvent.click(pressed("Pages"));
    expect(
      await screen.findByRole("heading", { level: 1, name: "No pages in the trash" }, firstPage),
    ).toBeVisible();
    expect(screen.getByText("Pages you move to trash show up here.")).toBeVisible();

    fireEvent.click(pressed("All"));
    await rowOf("boarding-pass.pdf");
  });

  it("starts the sidebar on the list it shows", firstPageTest, async () => {
    renderNido(`${trashAddress}?show=pages`);
    expect(await screen.findByRole("navigation", { name: "Pages" }, firstPage)).toBeVisible();
  });
});

describe("Pages' and Projects' Trash rows", () => {
  it("open the Trash on their own list", firstPageTest, async () => {
    const router = renderNido(nest);
    fireEvent.click(await screen.findByRole("tab", { name: "Pages" }, firstPage));
    await screen.findByRole("navigation", { name: "Pages" });
    fireEvent.click(screen.getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(trashAddress));
    expect(router.state.location.search).toEqual({ show: "pages" });
    await waitFor(() => expect(pressed("Pages")).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByRole("button", { name: "Trash" })).toHaveAttribute("aria-current", "page");

    cleanup();
    const projects = renderNido(`${nest}/projects`);
    await screen.findByRole("navigation", { name: "Projects" }, firstPage);
    fireEvent.click(screen.getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(projects.state.location.search).toEqual({ show: "projects" }));
  });

  it("go to the open Trash tab and set its switch", firstPageTest, async () => {
    const router = renderNido(nest);
    fireEvent.click(await screen.findByRole("tab", { name: "Pages" }, firstPage));
    await screen.findByRole("navigation", { name: "Pages" });
    fireEvent.click(screen.getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(pressed("Pages")).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(pressed("All"));
    await waitFor(() => expect(router.state.location.search).toEqual({}));

    fireEvent.click(screen.getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ show: "pages" }));
    await waitFor(() => expect(pressed("Pages")).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getAllByRole("tab", { name: /Trash/ })).toHaveLength(1);
  });
});
