import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import {
  createId,
  createItem,
  createPageHeadCache,
  executeContentTransfer,
  planContentTransfer,
  takeNestTurn,
  undoChange,
  type TrashEntry,
  type UndoAnswer,
  type UndoChangeOptions,
  type UploadResult,
} from "@nido/core";
import type { MovePreview } from "@nido/core/move-review";
import { nodeFileSystem } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { errorReply } from "./error-reply.js";
import { registerItemRoutes } from "./item-routes.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { NestQueue } from "./nest-queue.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { registerTrashRoutes } from "./trash-routes.js";
import { registerUndoRoutes } from "./undo-routes.js";

let home = "";
let nest = "";
let nestId = "";
let app: FastifyInstance;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "nido-api-undo-"));
  nest = join(home, "nests", "one");
  nestId = createId();
  await mkdir(join(home, ".nido"), { recursive: true });
  await mkdir(join(nest, ".nido"), { recursive: true });
  const nests = [{ id: nestId, slug: "one", path: "nests/one" }];
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests }));
  await write("inbox/notes.md", "# Notes\n");
  await write("archive/notes.md", "old notes\n");
  await write("index.md", "[Notes](inbox/notes.md)\n");
  app = await createSignedInApp({ homePath: home });
});

afterEach(async () => {
  await app.close();
  await rm(home, { recursive: true, force: true });
});

async function write(path: string, content: string) {
  await mkdir(dirname(join(nest, path)), { recursive: true });
  await writeFile(join(nest, path), content);
}

const text = (path: string) => readFile(join(nest, path), "utf8");
const exists = (path: string) => existsSync(join(nest, path));
const get = (url: string) => app.inject({ method: "GET", url: `/v1/nests/${nestId}${url}` });
const post = (url: string, payload: object = {}) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}${url}`, payload });
const reading = async () => String((await get("/items?path=.")).headers[MOVE_COUNT_HEADER]);

async function planned(payload: object): Promise<string> {
  const { id } = (await post("/moves", payload)).json<{ id: string }>();
  for (;;) {
    const preview = (await get(`/moves/${id}`)).json<MovePreview>();
    if (preview.state === "ready") return id;
    if (preview.state !== "planning") throw new Error(JSON.stringify(preview));
    await Bun.sleep(20);
  }
}

async function moveEnded(id: string) {
  while ((await get(`/moves/${id}`)).json<MovePreview>().state === "running") await Bun.sleep(20);
  expect((await get(`/moves/${id}`)).json<MovePreview>().state).toBe("complete");
}

async function move(from: string, to: string, extra: object = {}): Promise<string> {
  const id = await planned({ from, to, ...extra });
  expect((await post(`/moves/${id}/run`, { confirmed: true })).statusCode).toBe(202);
  await moveEnded(id);
  return id;
}

async function startUndo(changeId: string): Promise<string> {
  const started = await post("/undos", { changeId });
  expect(started.statusCode).toBe(202);
  return started.json<{ id: string }>().id;
}

const undoState = async (id: string) => (await get(`/undos/${id}`)).json<UndoAnswer>();

async function undoEnded(id: string) {
  for (;;) {
    const answer = await undoState(id);
    if (answer.state !== "running") return answer;
    await Bun.sleep(20);
  }
}

const undo = async (changeId: string) => undoEnded(await startUndo(changeId));

async function undone(changeId: string) {
  const answer = await undo(changeId);
  if (answer.state !== "complete") throw new Error(JSON.stringify(answer));
  return answer;
}

async function refused(changeId: string) {
  const answer = await undo(changeId);
  if (answer.state !== "failed") throw new Error(JSON.stringify(answer));
  return answer;
}

/** Pauses the upload halfway through the file until the test calls `finish`. */
async function arrivingUpload(folder: string, name: string) {
  let finish = () => {};
  const gate = new Promise<void>((done) => (finish = done));
  const part = (head: string, body: string) =>
    `--cut\r\nContent-Disposition: form-data; ${head}\r\n\r\n${body}`;
  async function* body() {
    yield part('name="plan"', `${JSON.stringify({ folder })}\r\n`);
    yield part('name="path"', `${name}\r\n`);
    yield part(`name="file"; filename="${name}"`, "half");
    await gate;
    yield " and half\r\n--cut--\r\n";
  }
  const answer = Promise.resolve(
    app.inject({
      method: "POST",
      url: `/v1/nests/${nestId}/uploads`,
      headers: { "content-type": "multipart/form-data; boundary=cut" },
      payload: Readable.from(body()),
    }),
  );
  const journals = join(nest, ".nido", "transactions", "uploads");
  while ((await readdir(journals).catch(() => [])).length === 0) await Bun.sleep(20);
  return { answer, finish };
}

/** Sends the entire file in one request without pausing the upload. */
function arrivingFile(folder: string, name: string, choices: object = {}) {
  const part = (head: string, body: string) =>
    `--cut\r\nContent-Disposition: form-data; ${head}\r\n\r\n${body}\r\n`;
  return Promise.resolve(
    app.inject({
      method: "POST",
      url: `/v1/nests/${nestId}/uploads`,
      headers: { "content-type": "multipart/form-data; boundary=cut" },
      payload:
        part('name="plan"', JSON.stringify({ folder, choices })) +
        part('name="path"', name) +
        part(`name="file"; filename="${name}"`, "new") +
        "--cut--\r\n",
    }),
  );
}

describe("undo by change ID", () => {
  test("moves the file back, updates its links, and records the API as the caller", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    expect(await text("index.md")).toBe("[Notes](archive/meeting.md)\n");

    const back = await undone(id);

    expect(back).toEqual({
      id: back.id,
      state: "complete",
      undid: id,
      steps: [
        {
          action: "move",
          id: expect.any(String),
          from: "archive/meeting.md",
          to: "inbox/notes.md",
        },
      ],
    });
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
    expect(await text("index.md")).toBe("[Notes](inbox/notes.md)\n");
    const record = JSON.parse(await text(`.nido/audit/undos/${back.id}.json`));
    expect(record).toMatchObject({ undoes: id, authority: "local-api" });
  });

  test("redoes a move and updates links when given the undo ID", async () => {
    const back = await undone(await move("inbox/notes.md", "archive/meeting.md"));
    expect(exists("inbox/notes.md")).toBe(true);

    await undone(back.id);

    expect(exists("inbox/notes.md")).toBe(false);
    expect(await text("index.md")).toBe("[Notes](archive/meeting.md)\n");
  });

  test("restores the original file name", async () => {
    const id = await move("inbox/notes.md", "inbox/plan.md");
    await undone(id);
    expect(await readdir(join(nest, "inbox"))).toEqual(["notes.md"]);
  });

  test("restores the page title and folder name together", async () => {
    const { path } = await createItem(nest, { kind: "page", folder: ".", name: "Trip" });
    const before = await text(`${path}/page.md`);
    const saved = (await post("/items/title", { path, title: "Journey" })).json<{
      path: string;
      moved: boolean;
      changeId: string;
    }>();
    expect(saved.moved).toBe(true);

    await undone(saved.changeId);

    expect(exists(saved.path)).toBe(false);
    expect(await text(`${path}/page.md`)).toBe(before);
  });

  test("restores a trashed file and sends it back to trash when undoing a restore", async () => {
    const trash = async () =>
      (await post("/trash", { path: "inbox/notes.md" })).json<{ entry: TrashEntry }>().entry;
    await undone((await trash()).id);
    expect(await text("inbox/notes.md")).toBe("# Notes\n");

    const entry = await trash();
    const restored = (await post(`/trash/${entry.id}/restore`)).json<{ changeId: string }>();
    expect(exists("inbox/notes.md")).toBe(true);

    await undone(restored.changeId);
    expect(exists("inbox/notes.md")).toBe(false);
  });

  test("restores both files after Replace and follows the moved file from an earlier listing", async () => {
    const id = await move("inbox/notes.md", "archive/notes.md", { ifTaken: "replace" });
    const seen = await reading();

    const back = await undone(id);

    expect(back.steps.map((step) => step.action)).toEqual(["move", "restore"]);
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
    expect(await text("archive/notes.md")).toBe("old notes\n");
    const trashed = await post("/trash", { path: "archive/notes.md", seen });
    expect(trashed.json<{ entry: TrashEntry }>().entry.path).toBe("inbox/notes.md");
    expect(await text("archive/notes.md")).toBe("old notes\n");
  });

  test("restores the original file on Undo and the uploaded file on Redo", async () => {
    const uploaded = await arrivingFile("archive", "notes.md", { "notes.md": "replace" });
    const { changeId, replaced } = uploaded.json<UploadResult>();
    expect(replaced).toEqual(["archive/notes.md"]);
    expect(await text("archive/notes.md")).toBe("new");

    const back = await undone(changeId!);

    expect(back.steps.map((step) => step.action)).toEqual(["trash", "restore"]);
    expect(await text("archive/notes.md")).toBe("old notes\n");

    await undone(back.id);
    expect(await text("archive/notes.md")).toBe("new");
  });

  test("undoes a move made before the API restarted", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    await app.close();
    app = await createSignedInApp({ homePath: home });
    await undone(id);
    expect(exists("inbox/notes.md")).toBe(true);
  });
});

describe("undo results after an API restart", () => {
  test("runs an undo only once when the client sends the same ID twice and again after a restart", async () => {
    const moveId = await move("inbox/notes.md", "archive/meeting.md");
    const id = createId();
    const send = () => post("/undos", { changeId: moveId, id });
    const [first, second] = await Promise.all([send(), send()]);
    expect([first.json(), second.json()]).toEqual([{ id }, { id }]);
    expect((await undoEnded(id)).state).toBe("complete");
    expect(await text("inbox/notes.md")).toBe("# Notes\n");

    await app.close();
    app = await createSignedInApp({ homePath: home });
    expect((await send()).statusCode).toBe(202);
    expect((await undoEnded(id)).state).toBe("complete");
    expect((await readdir(join(nest, ".nido/audit/undos"))).length).toBe(1);
  });

  test("rejects an undo ID that isn’t a UUIDv7 or already belongs to another change", async () => {
    const changeId = await move("inbox/notes.md", "archive/meeting.md");
    for (const id of ["undo-1", crypto.randomUUID(), changeId]) {
      expect((await post("/undos", { changeId, id })).statusCode).toBe(400);
    }
    expect(await text("archive/meeting.md")).toBe("# Notes\n");
  });

  test("rejects a late request after confirming that it never arrived", async () => {
    const changeId = await move("inbox/notes.md", "archive/meeting.md");
    const code = async (url: string) =>
      (await get(url)).json<{ error: { code: string } }>().error.code;
    const id = createId();
    await Bun.sleep(5);
    // Without a wait, or with one from before the API started, it can't be sure.
    expect(await code(`/undos/${id}`)).toBe("undo-not-found");
    expect(await code(`/undos/${id}?waitedMs=3600000`)).toBe("undo-not-found");
    expect(await code(`/undos/${id}?waitedMs=1`)).toBe("undo-not-received");

    const late = await post("/undos", { changeId, id });
    expect([late.statusCode, late.json()]).toEqual([409, { error: { code: "undo-not-received" } }]);
    expect(await text("archive/meeting.md")).toBe("# Notes\n");
  });

  test("returns the item’s location when the undo result is missing and rejects a late request with the same ID", async () => {
    const changeId = await move("inbox/notes.md", "archive/meeting.md");
    const id = createId();
    const missing = await get(`/undos/${id}?waitedMs=3600000&changeId=${changeId}`);
    expect([missing.statusCode, missing.json<unknown>()]).toEqual([
      404,
      {
        error: {
          code: "undo-not-found",
          places: { item: { in: "nest", path: "archive/meeting.md" } },
        },
      },
    ]);
    expect((await post("/undos", { changeId, id })).statusCode).toBe(409);
    expect(await text("archive/meeting.md")).toBe("# Notes\n");
  });

  test("reports an incomplete undo when only its journal remains after a restart", async () => {
    const changeId = await move("inbox/notes.md", "archive/meeting.md");
    const id = createId();
    const folder = join(nest, ".nido/transactions/undos");
    await mkdir(folder, { recursive: true });
    const journal = {
      schema: "nido.undo-transaction.v1",
      id,
      authority: "local-api",
      undoes: changeId,
      startedAt: new Date().toISOString(),
      actions: [{ action: "move", from: "archive/meeting.md", to: "inbox/notes.md" }],
      done: [],
      pendingTransferId: null,
    };
    await writeFile(join(folder, `${id}.json`), JSON.stringify(journal));
    expect(await undoState(id)).toEqual({
      id,
      state: "failed",
      error: { code: "incomplete" },
      places: { item: { in: "nest", path: "archive/meeting.md" } },
      steps: [],
    });
  });

  test("reports an undo as incomplete when its journal can’t be read, and names it as the reason for refusing another", async () => {
    const changeId = await move("inbox/notes.md", "archive/meeting.md");
    const id = createId();
    const folder = join(nest, ".nido/transactions/undos");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, `${id}.json`), "{");

    const incomplete: UndoAnswer = { id, state: "failed", error: { code: "incomplete" } };
    expect((await get(`/undos/${id}?changeId=${changeId}`)).json<unknown>()).toEqual(incomplete);
    expect((await post("/undos", { changeId, id })).statusCode).toBe(202);
    expect(await undoState(id)).toEqual(incomplete);

    expect(await undo(changeId)).toMatchObject({
      state: "failed",
      error: {
        code: "unfinished",
        cause: "earlier-undo",
        damagedFile: `.nido/transactions/undos/${id}.json`,
      },
    });
    expect(await text("archive/meeting.md")).toBe("# Notes\n");
  });

  test("reads a completed undo from disk without a move count and returns 404 for a move ID", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    const back = await undone(id);
    await app.close();
    app = await createSignedInApp({ homePath: home });

    const answer = await get(`/undos/${back.id}`);

    expect(answer.json<UndoAnswer>()).toEqual(back);
    expect(answer.headers[MOVE_COUNT_HEADER]).toBeUndefined();
    expect((await get(`/undos/${id}`)).statusCode).toBe(404);
  });
});

describe("undo refusals", () => {
  test("distinguishes an unknown change ID from a permanent deletion", async () => {
    const unknown = await refused(createId());
    expect(unknown.error.code).toBe("not-found");
    expect(unknown).not.toHaveProperty("steps");
    expect((await refused("../../home.json")).error.code).toBe("not-found");

    await post("/items/delete", { path: "archive/notes.md", confirmed: true });
    const [record] = await readdir(join(nest, ".nido/audit/deletes"));
    const deleted = await refused(record!.replace(".json", ""));
    expect(deleted.error.code).toBe("deleted");
    expect(JSON.stringify(deleted)).not.toContain(home);
  });

  test("preserves later edits and keeps the earlier listing valid", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    const seen = await reading();
    await write("archive/meeting.md", "# Notes, edited\n");

    expect((await refused(id)).error.code).toBe("changed");

    expect(await text("archive/meeting.md")).toBe("# Notes, edited\n");
    expect(exists("inbox/notes.md")).toBe(false);
    expect(await reading()).toBe(seen);
    await move("archive/meeting.md", "inbox/again.md", { fromSeen: seen });
    expect(await text("inbox/again.md")).toBe("# Notes, edited\n");
  });

  test("leaves both files in place when the original name is taken", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    const seen = await reading();
    await write("inbox/notes.md", "new\n");

    expect((await refused(id)).error).toEqual({
      code: "refused",
      message: "Unable to undo: “notes.md” already exists in `inbox`.",
      cause: "name-taken",
    });

    expect(await text("inbox/notes.md")).toBe("new\n");
    expect(await text("archive/meeting.md")).toBe("# Notes\n");
    expect(await reading()).toBe(seen);
  });

  test("refuses to undo a move after another program moves the file again", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    const plan = await planContentTransfer("move", nest, "archive/meeting.md", nest, "moved.md");
    await executeContentTransfer(plan, {
      confirmed: true,
      planId: plan.id,
      authority: "local-cli",
    });

    expect((await refused(id)).error.code).toBe("changed");
    expect(await text("moved.md")).toBe("# Notes\n");
  });

  test("requires undoing the title change before undoing the move", async () => {
    // Use a page with an ID and an unquoted title. Undoing a title change doesn't remove an ID
    // added during the save or restore quotes. Either difference causes the earlier move's undo to
    // fail with `changed`.
    const path = "inbox/trip";
    const page = `---\ntitle: Trip\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\n---\n`;
    await write(`${path}/page.md`, page);
    await write("index.md", "[Trip](inbox/trip/page.md)\n");
    const moved = await move(path, "archive/trip");
    const titled = (await post("/items/title", { path: "archive/trip", title: "Journey" })).json<{
      path: string;
      changeId: string;
    }>();

    expect((await refused(moved)).error.code).toBe("changed");
    expect(exists(titled.path)).toBe(true);

    await undone(titled.changeId);
    await undone(moved);
    expect(await text(`${path}/page.md`)).toBe(page);
    expect(await text("index.md")).toBe("[Trip](inbox/trip/page.md)\n");
    expect(exists("archive/trip")).toBe(false);
  });

  test("rejects invalid request bodies, unknown Nests, and unknown undo IDs", async () => {
    expect((await post("/undos", {})).statusCode).toBe(400);
    expect((await post("/undos", { changeId: createId(), last: true })).statusCode).toBe(400);
    const elsewhere = await app.inject({
      method: "POST",
      url: "/v1/nests/no-such-nest/undos",
      payload: { changeId: createId() },
    });
    expect(elsewhere.statusCode).toBe(404);
    const missing = await get(`/undos/${createId()}`);
    expect([missing.statusCode, missing.json<unknown>()]).toEqual([
      404,
      { error: { code: "undo-not-found" } },
    ]);
  });
});

describe("undo during other changes", () => {
  test("waits for all uploads when the change record is missing", async () => {
    const upload = await arrivingUpload("inbox", "photo.txt");
    const undoId = await startUndo(createId());
    await Bun.sleep(100);
    expect((await undoState(undoId)).state).toBe("running");
    upload.finish();
    expect((await upload.answer).statusCode).toBe(200);
    expect(await undoEnded(undoId)).toMatchObject({ error: { code: "not-found" } });
  });

  test("completes only one of two simultaneous requests to undo the same change", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    const answers = await Promise.all([undo(id), undo(id)]);
    expect(answers.map((answer) => answer.state).sort()).toEqual(["complete", "failed"]);
    const failed = answers.find((answer) => answer.state === "failed");
    expect(failed).toMatchObject({ error: { code: "changed" } });
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
    expect(exists("archive/meeting.md")).toBe(false);
  });

  test("waits for a running move even when undoing a different change", async () => {
    await write("plan.md", "# Plan\n");
    const earlier = await move("plan.md", "archive/plan.md");
    const running = await planned({ from: "inbox/notes.md", to: "archive/meeting.md" });
    // Hold the Nest lock so the API reports the move as running before it has a record.
    const held = await takeNestTurn(nest, { kind: "alone" }, { what: "change" });
    const undos: string[] = [];
    try {
      await post(`/moves/${running}/run`, { confirmed: true });
      undos.push(await startUndo(running), await startUndo(earlier));
      expect((await get(`/moves/${running}`)).json<MovePreview>().state).toBe("running");
      for (const id of undos) expect((await undoState(id)).state).toBe("running");
    } finally {
      await held.release();
    }
    await moveEnded(running);
    for (const id of undos) expect((await undoEnded(id)).state).toBe("complete");
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
    expect(await text("plan.md")).toBe("# Plan\n");
  });

  test("follows the file from an earlier listing and keeps the undo’s move count after another move", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    const seen = await reading();
    const undoId = await startUndo(id);
    await undoEnded(undoId);
    const label = String((await get(`/undos/${undoId}`)).headers[MOVE_COUNT_HEADER]);
    expect(label).toBe(await reading());
    expect(label).not.toBe(seen);

    await move("archive/meeting.md", "followed.md", { fromSeen: seen });

    expect(await text("followed.md")).toBe("# Notes\n");
    expect((await get(`/undos/${undoId}`)).headers[MOVE_COUNT_HEADER]).toBe(label);
  });

  test("proceeds while an upload to an unrelated path is still running", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    const upload = await arrivingUpload("inbox", "photo.txt");
    try {
      await undone(id);
      expect(exists("inbox/photo.txt")).toBe(false);
    } finally {
      upload.finish();
    }
    expect((await upload.answer).statusCode).toBe(200);
    expect(await text("inbox/photo.txt")).toBe("half and half");
  });

  test("waits for an upload into the moved folder and then reports that the folder changed", async () => {
    await write("inbox/box/a.txt", "a");
    const id = await move("inbox/box", "archive/box");
    const upload = await arrivingUpload("archive/box", "photo.txt");
    const undoId = await startUndo(id);
    await Bun.sleep(100);
    expect((await undoState(undoId)).state).toBe("running");
    upload.finish();
    expect((await upload.answer).statusCode).toBe(200);

    expect(await undoEnded(undoId)).toMatchObject({ error: { code: "changed" } });
    expect(await text("archive/box/photo.txt")).toBe("half and half");
    expect(exists("inbox/box")).toBe(false);
  });

  test.each([
    {
      name: "the undo of a move",
      folder: "inbox/box",
      change: () => move("inbox/box", "archive/box"),
    },
    {
      name: "the redo of a move",
      folder: "archive/box",
      change: async () => (await undone(await move("inbox/box", "archive/box"))).id,
    },
    {
      name: "the restore from trash",
      folder: "inbox/box",
      change: async () =>
        (await post("/trash", { path: "inbox/box" })).json<{ entry: TrashEntry }>().entry.id,
    },
  ])("delays uploads into the returning folder until $name finishes", async (undoing) => {
    await write("inbox/box/a.txt", "a");
    const changeId = await undoing.change();
    const brought = join(nest, undoing.folder);
    let open = () => {};
    const opened = new Promise<void>((done) => (open = done));
    let pause = () => {};
    const paused = new Promise<void>((done) => (pause = done));
    // Pause as soon as the folder is back. For a restore, wait until the rename finishes. For a
    // move, pause after copying and before removing the first original.
    const { rename, removeFile } = nodeFileSystem;
    const renames = spyOn(nodeFileSystem, "rename").mockImplementation(async (from, to) => {
      await rename(from, to);
      if (to !== brought) return;
      pause();
      await opened;
    });
    const removals = spyOn(nodeFileSystem, "removeFile").mockImplementation(async (path) => {
      if (String(path).endsWith(join("box", "a.txt"))) {
        pause();
        await opened;
      }
      await removeFile!(path);
    });
    try {
      const undoId = await startUndo(changeId);
      await paused;
      const upload = arrivingFile(undoing.folder, "new.txt");
      // Allow up to 2s for a premature upload to create a second file on a busy machine.
      let during = await readdir(brought);
      for (let checks = 0; during.length === 1 && checks < 40; checks += 1) {
        await Bun.sleep(50);
        during = await readdir(brought);
      }
      open();

      expect(await undoEnded(undoId)).toMatchObject({ state: "complete" });
      expect(during).toEqual(["a.txt"]);
      expect((await upload).statusCode).toBe(200);
      expect((await readdir(brought)).sort()).toEqual(["a.txt", "new.txt"]);
    } finally {
      open();
      renames.mockRestore();
      removals.mockRestore();
    }
  });
});

describe("undoing a move with Replace", () => {
  /** Run Replace through Core because this test app has no move routes. */
  async function replaceOldNotes(): Promise<string> {
    const plan = await planContentTransfer(
      "move",
      nest,
      "inbox/notes.md",
      nest,
      "archive/notes.md",
      { ifTaken: "replace" },
    );
    const approval = { confirmed: true, planId: plan.id, authority: "local-cli" } as const;
    expect((await executeContentTransfer(plan, approval)).status).toBe("complete");
    return plan.id;
  }

  /**
   * Share one queue and path log across the test routes. Let `look` override the options the undo
   * route passes to Core.
   */
  async function undoApp(look: (options: UndoChangeOptions) => Partial<UndoChangeOptions>) {
    await app.close();
    const moves = new NestQueue();
    const counts = new PathLog({ queue: moves });
    const hub = createNestChangeHub();
    const headCache = createPageHeadCache();
    const catalogs = createKeptCatalogs(hub, headCache, counts);
    const idMaps = createKeptIdMaps(hub, catalogs, counts);
    app = createBareRoutesApp();
    app.setErrorHandler((error, _request, reply) => {
      const { status, body } = errorReply(error);
      return reply.code(status).send(body);
    });
    app.addHook("preClose", async () => hub.close());
    await registerItemRoutes(app, { homePath: home, headCache, idMaps, catalogs, counts });
    await registerTrashRoutes(app, { homePath: home, idMaps, moves, counts });
    await registerUndoRoutes(app, {
      homePath: home,
      idMaps,
      moves,
      counts,
      undo: (root, id, options) => undoChange(root, id, { ...options, ...look(options) }),
    });
  }

  test.each([
    { name: "undo", text: "old notes\n", change: replaceOldNotes },
    {
      name: "redo",
      text: "# Notes\n",
      change: async () => (await undone(await replaceOldNotes())).id,
    },
  ])("$name waits for an upload with the same name and finishes both steps", async (undoing) => {
    const changeId = await undoing.change();
    const upload = await arrivingUpload("archive", "notes.md");
    let undoId = "";
    try {
      undoId = await startUndo(changeId);
      await Bun.sleep(200);
      expect((await undoState(undoId)).state).toBe("running");
    } finally {
      upload.finish();
    }
    // The name stays taken while the upload finishes. Without a choice for that name, the upload
    // gets a 409.
    expect((await upload.answer).statusCode).toBe(409);

    expect(await undoEnded(undoId)).toMatchObject({ state: "complete" });
    expect(await text("archive/notes.md")).toBe(undoing.text);
  });

  test("targets the restored file when the listing was read during the restore", async () => {
    const changeId = await replaceOldNotes();
    let undoId = "";
    let seen = "";
    const running: UndoAnswer[] = [];
    await undoApp((options) => ({
      aroundStep: (action, run) =>
        options.aroundStep!(action, async () => {
          const step = await run();
          // Check the undo status or read the list after the step changes the files but before the
          // path log updates.
          if (action.action === "move") running.push(await undoState(undoId));
          else seen = await reading();
          return step;
        }),
    }));

    undoId = await startUndo(changeId);
    const ended = await undoEnded(undoId);
    if (ended.state !== "complete") throw new Error(JSON.stringify(ended));
    const [back] = ended.steps;
    expect(running).toEqual([{ id: undoId, state: "running", moveId: back!.id }]);
    const trashed = await post("/trash", { path: "archive/notes.md", seen });

    expect(trashed.json<{ entry: TrashEntry }>().entry.path).toBe("archive/notes.md");
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
  });

  test("reports the completed move when restore fails and follows the moved file from an earlier listing", async () => {
    const id = await move("inbox/notes.md", "archive/notes.md", { ifTaken: "replace" });
    const seen = await reading();
    // Put a file where the restore needs to write its records so the second step fails.
    await write(".nido/audit/restores", "");

    const answer = await refused(id);

    expect(answer.error.code).toBe("incomplete");
    expect(answer.steps).toEqual([
      { action: "move", id: expect.any(String), from: "archive/notes.md", to: "inbox/notes.md" },
    ]);
    const followed = await post("/trash", { path: "archive/notes.md", seen });
    expect(followed.json<{ entry: TrashEntry }>().entry.path).toBe("inbox/notes.md");
  });

  test("reports all completed steps without exposing the Nest root when the undo record cannot be saved", async () => {
    const id = await move("inbox/notes.md", "archive/meeting.md");
    await write(".nido/audit/undos", "");

    const answer = await refused(id);

    expect(answer.error.code).toBe("incomplete");
    expect(answer.error.message).toContain(".nido/audit/undos");
    expect(answer.error.message).not.toContain(nest);
    expect(answer.steps?.map((step) => step.action)).toEqual(["move"]);
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
  });

  test("invalidates only the destination path after a move rolls back", async () => {
    for (let file = 0; file < 5; file += 1) await write(`archive/box/${file}.txt`, `${file}`);
    const plan = await planContentTransfer("move", nest, "archive/box", nest, "inbox/box");
    await executeContentTransfer(plan, {
      confirmed: true,
      planId: plan.id,
      authority: "local-cli",
    });
    await undoApp((options) => ({
      onMove: (moveId) => {
        options.onMove?.(moveId);
        // Change the source after copying starts to force a rollback.
        const addFile = () => {
          if (exists("archive/box")) writeFileSync(join(nest, "inbox/box/new.txt"), "new");
          else setImmediate(addFile);
        };
        addFile();
      },
    }));
    const seen = await reading();

    expect((await refused(plan.id)).error.code).toBe("refused");

    expect(exists("archive/box")).toBe(false);
    const target = await post("/trash", { path: "archive/box", seen });
    expect(target.json<unknown>()).toMatchObject({ error: { code: "item-gone" } });
    const source = await post("/trash", { path: "inbox/box", seen });
    expect(source.json<{ entry: TrashEntry }>().entry.path).toBe("inbox/box");
  });

  test("invalidates both paths when a move stops partway", async () => {
    const changeId = await replaceOldNotes();
    await undoApp((options) => ({
      onMove: (moveId) => {
        options.onMove?.(moveId);
        // Create the transaction file first so the move fails when it tries to create the same
        // file.
        const records = join(nest, ".nido", "transactions", "transfers");
        mkdirSync(records, { recursive: true });
        writeFileSync(join(records, `${moveId}.json`), "{}");
      },
    }));
    const seen = await reading();

    const answer = await refused(changeId);

    expect(answer).toMatchObject({ error: { code: "incomplete" }, steps: [] });
    expect(JSON.stringify(answer)).not.toContain(home);
    for (const path of ["archive/notes.md", "inbox/notes.md"]) {
      const old = await post("/trash", { path, seen });
      expect(old.json<unknown>()).toMatchObject({ error: { code: "reading-stale" } });
    }
  });
});

describe("undoing a move between Nests", () => {
  let other = "";
  let otherId = "";
  let changeId = "";

  beforeEach(async () => {
    other = join(home, "nests", "two");
    otherId = createId();
    const nests = [
      { id: nestId, slug: "one", path: "nests/one" },
      { id: otherId, slug: "two", path: "nests/two" },
    ];
    await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests }));
    await mkdir(join(other, ".nido"), { recursive: true });
    for (const { id, slug, path } of nests) {
      const metadata = { version: 1, id, displayName: slug, purpose: "personal" };
      await writeFile(join(home, path, ".nido", "nest.json"), JSON.stringify(metadata));
    }
    // Simulate a CLI move because the API can only move items within one Nest.
    const plan = await planContentTransfer("move", nest, "inbox/notes.md", other, "notes.md");
    const approval = { confirmed: true, planId: plan.id, authority: "local-cli" } as const;
    expect((await executeContentTransfer(plan, approval)).status).toBe("complete");
    changeId = plan.id;
  });

  const inNest = (id: string, method: "GET" | "POST", url: string, payload?: object) =>
    app.inject({ method, url: `/v1/nests/${id}${url}`, ...(payload && { payload }) });

  async function undoIn(id: string, undoes: string): Promise<UndoAnswer> {
    const started = await inNest(id, "POST", "/undos", { changeId: undoes });
    const url = `/undos/${started.json<{ id: string }>().id}`;
    for (;;) {
      const answer = (await inNest(id, "GET", url)).json<UndoAnswer>();
      if (answer.state !== "running") return answer;
      await Bun.sleep(20);
    }
  }

  test("works from either Nest, and an earlier listing of the Nest it left says it's gone", async () => {
    const listing = await inNest(otherId, "GET", "/items?path=.");
    const seen = String(listing.headers[MOVE_COUNT_HEADER]);

    const undone = await undoIn(nestId, changeId);

    expect(undone).toMatchObject({
      state: "complete",
      steps: [{ from: "notes.md", to: "inbox/notes.md", fromNestId: otherId, toNestId: nestId }],
    });
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
    expect(existsSync(join(other, "notes.md"))).toBe(false);
    const gone = await inNest(otherId, "POST", "/trash", { path: "notes.md", seen });
    expect(gone.json<unknown>()).toMatchObject({ error: { code: "item-gone" } });
    // The same undo ID must work in the other Nest.
    expect((await inNest(otherId, "GET", `/undos/${undone.id}`)).json<UndoAnswer>()).toEqual(
      undone,
    );

    expect((await undoIn(otherId, undone.id)).state).toBe("complete");
    expect(exists("inbox/notes.md")).toBe(false);
    expect(existsSync(join(other, "notes.md"))).toBe(true);
  });

  test("runs once when both Nests ask at the same time", async () => {
    const answers = await Promise.all([undoIn(nestId, changeId), undoIn(otherId, changeId)]);

    expect(answers.map(({ state }) => state).sort()).toEqual(["complete", "failed"]);
    const failed = answers.find(({ state }) => state === "failed");
    expect(failed).toMatchObject({ error: { code: "changed" } });
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
  });

  test("waits for a change in the other Nest", async () => {
    const held = await takeNestTurn(other, { kind: "alone" }, { what: "change" });
    const running = undoIn(nestId, changeId);
    try {
      await Bun.sleep(300);
      expect(exists("inbox/notes.md")).toBe(false);
    } finally {
      await held.release();
    }
    expect((await running).state).toBe("complete");
  });

  test("doesn't say where the item is when an undo stops partway", async () => {
    // The undo saves its record in both Nests last.
    await writeFile(join(other, ".nido", "audit", "undos"), "");

    const stopped = await undoIn(nestId, changeId);

    expect(stopped).toMatchObject({
      state: "failed",
      error: { code: "incomplete" },
      places: { item: null },
      steps: [{ action: "move", toNestId: nestId }],
    });
    expect(await text("inbox/notes.md")).toBe("# Notes\n");
    const unknown = await inNest(nestId, "GET", `/undos/${createId()}?changeId=${changeId}`);
    expect(unknown.json<unknown>()).toEqual({ error: { code: "undo-not-found" } });
  });

  test("names the other Nest when it can't be found", async () => {
    await rm(join(other, ".nido", "nest.json"));
    expect(await undoIn(nestId, changeId)).toMatchObject({
      state: "failed",
      error: {
        code: "other-nest",
        message: `Unable to move \`notes.md\` back from \`two\` because that Nest can't be found.`,
      },
    });
  });
});
