import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, relative, sep } from "node:path";
import { Readable } from "node:stream";
import {
  executeContentTransfer,
  moveToTrash,
  readNidoPageMetadata,
  refreshNestCatalog,
  createPageHeadCache,
  renamePage,
  savePageFile,
  updateSettings,
  type PageDocument,
} from "@nido/core";
import type {
  ItemDetails,
  PageEdit,
  PageSaveAnswer,
  PageTitleAnswer,
} from "@nido/core/content-contract";
import { buildSampleHome, nodeFileSystem, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { registerCreateRoutes } from "./create-routes.js";
import { errorReply } from "./error-reply.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createMovePreviews } from "./move-previews.js";
import { registerMoveRoutes } from "./move-routes.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { NestQueue } from "./nest-queue.js";
import { registerPageSaveRoutes } from "./page-save-routes.js";
import { registerPageTitleRoutes } from "./page-title-routes.js";
import { registerUploadRoutes } from "./upload-routes.js";
import { listenLocally, openEventStream } from "./testing/event-stream.js";
import { PathLog } from "./path-log.js";

const counts = new PathLog();

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-page-title-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const retitle = (path: string, title: string, nestId = nest.id) =>
  app.inject({
    method: "POST",
    url: `/v1/nests/${nestId}/items/title`,
    payload: { path, title },
  });

const create = async (name?: string) =>
  (
    await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/create`,
      payload: { kind: "page", folder: ".", ...(name === undefined ? {} : { name }) },
    })
  ).json<{ path: string }>().path;

const read = async (path: string) =>
  (
    await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/items/document`, query: { path } })
  ).json<PageDocument>();

const save = (payload: object) =>
  app.inject({ method: "POST", url: `/v1/nests/${nest.id}/items/document/edits`, payload });

/** An edit that puts a paragraph of `value` after the page's first `index` blocks. */
const insert = (index: number, value: string): PageEdit => ({
  parent: null,
  from: index,
  to: index,
  blocks: [
    {
      kind: "new",
      data: { type: "paragraph", inline: [{ type: "text", value }] },
      continues: null,
      children: [],
    },
  ],
});

const fileText = (path: string) => readFile(join(nest.path, path, "page.md"), "utf8");

/** A Nido page with an ID and some text, and its document. */
async function pageWithText(): Promise<{ path: string; id: string; document: PageDocument }> {
  const path = await create();
  const text = await fileText(path);
  await writeFile(join(nest.path, path, "page.md"), `${text}First line.\n`);
  const document = await read(path);
  return { path, id: readNidoPageMetadata(text)!.id, document };
}

describe("POST /v1/nests/:nestId/items/title", () => {
  test("saves the title and answers the page's new path and the change", async () => {
    const path = await create();
    const reply = await retitle(path, "Trip plan");
    expect(reply.statusCode).toBe(200);
    const answer = reply.json<PageTitleAnswer>();
    expect(answer).toMatchObject({ path: "trip-plan", moved: true });
    expect(answer.changeId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(await fileText("trip-plan")).toContain("title: Trip plan");
    expect(existsSync(join(nest.path, path))).toBe(false);
  });

  test("a title that makes the same name keeps the path", async () => {
    await create("Trip plan");
    const answer = (await retitle("trip-plan", "Trip Plan")).json<PageTitleAnswer>();
    expect(answer).toMatchObject({ path: "trip-plan", moved: false });
  });

  test("follows the name settings", async () => {
    await updateSettings(homePath, {
      set: { "pages.nameSeparator": "underscore", "pages.nameCase": "keep" },
    });
    const path = await create();
    expect((await retitle(path, "Trip Plan")).json()).toMatchObject({ path: "Trip_Plan" });
  });

  test("a title another page has is saved, and the answer has the numbered path", async () => {
    await create("Notes");
    const path = await create();
    const reply = await retitle(path, "Notes");
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({ path: "notes-2", moved: true });
    expect(await fileText("notes-2")).toContain("title: Notes\n");
  });

  test("answers each refusal as its own sentence, and changes nothing", async () => {
    const path = await create();
    await writeFile(join(nest.path, "loose.md"), "# Loose\n");
    const cases: [string, string, number, string, string, string?][] = [
      [path, "  ", 400, "empty-title", "Unable to rename `untitled`: the title is empty"],
      [
        path,
        "?*",
        400,
        "no-name",
        "Unable to rename `untitled`: “?*” would leave the folder name empty",
      ],
      [
        path,
        "nul",
        400,
        "reserved-name",
        "Unable to rename `untitled`: `nul` is a reserved name on Windows",
        "nul",
      ],
      ["gone", "X", 404, "not-found", "Unable to rename `gone`: the page couldn't be found"],
      [
        "loose.md",
        "X",
        400,
        "no-title",
        "Unable to rename `loose.md`: use `nido move` to rename a standalone Markdown file",
      ],
      ["inbox", "X", 400, "not-a-page", "Unable to rename `inbox`: this item isn't a page"],
    ];
    const before = await fileText(path);
    for (const [at, title, status, code, message, folderName] of cases) {
      const reply = await retitle(at, title);
      expect({ status: reply.statusCode, body: reply.json() }).toEqual({
        status,
        body: { error: { code, message, ...(folderName && { folderName }) } },
      });
    }
    expect(await fileText(path)).toBe(before);
  });

  test("refuses a body without a path or a title, and a Nest that isn't there", async () => {
    const missing = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/title`,
      payload: { path: "x" },
    });
    expect(missing.statusCode).toBe(400);
    expect((await retitle("x", "Y", "00000000-0000-7000-8000-000000000000")).statusCode).toBe(404);
  });
});

describe("a title and the page's text saved one after the other", () => {
  test("a text edit made before the title, saved after it, keeps the title and lands at the new path", async () => {
    const { path, id, document } = await pageWithText();
    expect((await retitle(path, "Trip plan")).statusCode).toBe(200);
    // The editor still holds the old revision and the old path.
    const reply = await save({
      path,
      id,
      revision: document.revision,
      startText: document.text,
      startBom: document.bom,
      edits: [insert(1, "Typed before the title.")],
    });
    const answer = reply.json<PageSaveAnswer>();
    expect(answer).toMatchObject({ status: "saved", path: "trip-plan" });
    const text = await fileText("trip-plan");
    expect(text).toContain("title: Trip plan");
    expect(text).toContain("name: trip-plan");
    expect(text).toContain("First line.");
    expect(text).toContain("Typed before the title.");
  });

  test("a title saved after a text edit keeps the edit", async () => {
    const { path, id, document } = await pageWithText();
    const saved = await save({
      path,
      id,
      revision: document.revision,
      edits: [insert(1, "Saved first.")],
    });
    expect(saved.json<PageSaveAnswer>()).toMatchObject({ status: "saved" });
    expect((await retitle(path, "Trip plan")).statusCode).toBe(200);
    const text = await fileText("trip-plan");
    expect(text).toContain("title: Trip plan");
    expect(text).toContain("Saved first.");
  });
});

test("finds the page by ID immediately after a title change moves its folder in a watched Nest", async () => {
  await refreshNestCatalog(nest.path, { source: "startup" });
  const url = `${await listenLocally(app)}/v1/nests/${nest.id}/events`;
  await (await openEventStream(url)).readUntil("retry:");
  const path = await create();
  const id = readNidoPageMetadata(await readFile(join(nest.path, path, "page.md"), "utf8"))!.id;
  // Look up the page once to cache its original path.
  const before = await app.inject({ method: "GET", url: `/v1/items/${id}` });
  expect(before.json<ItemDetails>()).toMatchObject({ summary: { id, path } });

  const moved = (await retitle(path, "Trip plan")).json<PageTitleAnswer>();
  expect(moved).toMatchObject({ path: "trip-plan", moved: true });
  // Look up the same ID again without waiting for the file watcher.
  const found = await app.inject({ method: "GET", url: `/v1/items/${id}` });
  expect(found.statusCode).toBe(200);
  expect(found.json<ItemDetails>()).toMatchObject({ summary: { id, path: "trip-plan" } });
});

describe("Title saves and moves in the same Nest", () => {
  /** Pause a request until the test calls `release`. */
  function held() {
    let release = () => {};
    const promise = new Promise<void>((done) => (release = done));
    return { promise, release };
  }

  /** Find every folder whose `page.md` contains the requested ID, including duplicate copies. */
  async function foldersWith(id: string, at = nest.path): Promise<string[]> {
    const found: string[] = [];
    for (const entry of await readdir(at, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === ".nido" || entry.name === ".git") continue;
      const full = join(at, entry.name);
      const text = await readFile(join(full, "page.md"), "utf8").catch(() => "");
      if (text.includes(`id: ${id}`)) found.push(relative(nest.path, full).split(sep).join("/"));
      found.push(...(await foldersWith(id, full)));
    }
    return found;
  }

  const idAt = async (path: string) => readNidoPageMetadata(await fileText(path))!.id;

  /**
   * Give both routes the same queue so the test can pause either operation while the other waits.
   */
  async function heldApp(options: {
    rename?: typeof renamePage;
    execute?: typeof executeContentTransfer;
    save?: typeof savePageFile;
    moves?: NestQueue;
  }) {
    await app.close();
    app = createBareRoutesApp();
    app.setErrorHandler((error, _request, reply) => {
      const { status, body } = errorReply(error);
      return reply.code(status).send(body);
    });
    const { moves = new NestQueue() } = options;
    const idMaps = { forget() {} };
    await registerPageTitleRoutes(app, { homePath, idMaps, moves, rename: options.rename });
    await registerMoveRoutes(app, {
      homePath,
      previews: createMovePreviews(),
      movingNests: new Set(),
      idMaps,
      moves,
      ...(options.execute ? { execute: options.execute } : {}),
    });
    // Use the app's shared queue for title changes, text saves, item creation, and uploads.
    const hub = createNestChangeHub();
    const headCache = createPageHeadCache();
    const kept = createKeptIdMaps(hub, createKeptCatalogs(hub, headCache, counts), counts);
    app.addHook("preClose", async () => hub.close());
    await registerPageSaveRoutes(app, {
      homePath,
      headCache,
      idMaps: kept,
      moves,
      ...(options.save ? { save: options.save } : {}),
    });
    await registerCreateRoutes(app, { homePath, idMaps, moves });
    await registerUploadRoutes(app, { homePath, moves });
  }

  test("waits for the first title save and accepts the second at the new path", async () => {
    const path = await create();
    const first = held();
    const started: string[] = [];
    await heldApp({
      rename: async (root, at, title, options) => {
        started.push(title);
        if (title === "One") await first.promise;
        return renamePage(root, at, title, options);
      },
    });
    const one = retitle(path, "One");
    while (started.length === 0) await Bun.sleep(5);
    const two = retitle("one", "Two");
    await Bun.sleep(100);
    expect(started).toEqual(["One"]);
    first.release();
    expect((await one).statusCode).toBe(200);
    expect((await two).json<PageTitleAnswer>()).toMatchObject({ path: "two", moved: true });
    expect(started).toEqual(["One", "Two"]);
  });

  for (const moving of ["the page", "its folder"] as const) {
    test(`waits for the Move dialog to finish moving ${moving} before saving the title`, async () => {
      await mkdir(join(nest.path, "box"));
      const { path } = (
        await app.inject({
          method: "POST",
          url: `/v1/nests/${nest.id}/items/create`,
          payload: { kind: "page", folder: "box" },
        })
      ).json<{ path: string }>();
      const id = await idAt(path);
      await mkdir(join(nest.path, "shelf"));
      const move = held();
      let renamed = false;
      await heldApp({
        execute: async (plan, approval) => {
          await move.promise;
          return executeContentTransfer(plan, approval);
        },
        rename: async (...args) => {
          renamed = true;
          return renamePage(...args);
        },
      });
      const from = moving === "the page" ? path : "box";
      const { id: preview } = (
        await app.inject({
          method: "POST",
          url: `/v1/nests/${nest.id}/moves`,
          payload: { from, to: `shelf/${posix.basename(from)}` },
        })
      ).json<{ id: string }>();
      for (let i = 0; i < 400; i += 1) {
        const state = await app.inject({
          method: "GET",
          url: `/v1/nests/${nest.id}/moves/${preview}`,
        });
        if (state.json<{ state: string }>().state === "ready") break;
        await Bun.sleep(5);
      }
      const run = await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/moves/${preview}/run`,
        payload: { confirmed: true },
      });
      expect(run.statusCode).toBe(202);
      const title = retitle(path, "Garden");
      await Bun.sleep(100);
      expect(renamed).toBe(false);
      move.release();
      // The request still uses the old path, so it gets a 404 after the move finishes.
      expect((await title).statusCode).toBe(404);
      expect(await foldersWith(id)).toHaveLength(1);
    });
  }

  test("leaves one copy of the page when two title saves use the same path", async () => {
    const path = await create();
    const id = await idAt(path);
    for (let i = 0; i < 30; i += 1)
      await writeFile(join(nest.path, path, `f${i}.txt`), "x".repeat(20_000));
    const answers = await Promise.all([retitle(path, "One"), retitle(path, "Two")]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 404]);
    expect(await foldersWith(id)).toHaveLength(1);
    const listed = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/transfers` });
    expect(listed.json<{ transfers: unknown[] }>().transfers).toEqual([]);
  });

  test("preserves both links when two pages that link to each other are renamed concurrently", async () => {
    const one = await create("Page one");
    const two = await create("Page two");
    await writeFile(join(nest.path, one, "page.md"), `${await fileText(one)}[[page-two]]\n`);
    await writeFile(join(nest.path, two, "page.md"), `${await fileText(two)}[[page-one]]\n`);
    const ids = [await idAt(one), await idAt(two)];
    const answers = await Promise.all([retitle(one, "First page"), retitle(two, "Second page")]);
    expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200]);
    expect(await fileText("first-page")).toContain("[[second-page]]");
    expect(await fileText("second-page")).toContain("[[first-page]]");
    for (const id of ids) expect(await foldersWith(id)).toHaveLength(1);
    const listed = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/transfers` });
    expect(listed.json<{ transfers: unknown[] }>().transfers).toEqual([]);
  });

  /** Check whether the request finishes within 100ms. */
  const answered = async (reply: Promise<unknown>) =>
    Promise.race([reply.then(() => true), Bun.sleep(100).then(() => false)]);

  /** Record each rename and pause the one for `title` until the test releases it. */
  function heldRename(title: string) {
    const gate = held();
    const started: string[] = [];
    const rename: typeof renamePage = async (root, at, next, options) => {
      started.push(next);
      if (next === title) await gate.promise;
      return renamePage(root, at, next, options);
    };
    const begun = async () => {
      while (!started.includes(title)) await Bun.sleep(5);
    };
    return { rename, begun, release: gate.release };
  }

  test("saves text in the renamed folder after the title save finishes", async () => {
    const { path, id, document } = await pageWithText();
    const hold = heldRename("Trip plan");
    await heldApp({ rename: hold.rename });
    const title = retitle(path, "Trip plan");
    await hold.begun();
    // Send the editor's original path, revision, and text even though the rename has started.
    const typed = save({
      path,
      id,
      revision: document.revision,
      startText: document.text,
      startBom: document.bom,
      edits: [insert(1, "Typed.")],
    });
    expect(await answered(typed)).toBe(false);
    hold.release();
    expect((await title).statusCode).toBe(200);
    expect((await typed).statusCode).toBe(200);
    expect(await foldersWith(id)).toEqual(["trip-plan"]);
    expect(await fileText("trip-plan")).toContain("Typed.");
  });

  test("waits for the parent rename before saving a child page's text", async () => {
    const outer = await pageWithText();
    const inner = (
      await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/items/create`,
        payload: { kind: "page", folder: outer.path, name: "Inner" },
      })
    ).json<{ path: string }>().path;
    const innerId = await idAt(inner);
    const document = await read(inner);
    const hold = heldRename("Outer");
    await heldApp({ rename: hold.rename });
    const title = retitle(outer.path, "Outer");
    await hold.begun();
    const typed = save({
      path: inner,
      id: innerId,
      revision: document.revision,
      edits: [insert(0, "Typed inside.")],
    });
    expect(await answered(typed)).toBe(false);
    hold.release();
    expect((await title).statusCode).toBe(200);
    expect((await typed).statusCode).toBe(200);
    expect(await foldersWith(innerId)).toEqual(["outer/inner"]);
    expect(await fileText("outer/inner")).toContain("Typed inside.");
  });

  test("finishes the rename before rejecting a new page request that uses the old path", async () => {
    const { path, id } = await pageWithText();
    const hold = heldRename("Trip plan");
    await heldApp({ rename: hold.rename });
    const title = retitle(path, "Trip plan");
    await hold.begun();
    const made = app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/create`,
      payload: { kind: "page", folder: path, name: "Child" },
    });
    expect(await answered(made)).toBe(false);
    hold.release();
    expect((await title).statusCode).toBe(200);
    // This request still uses the old folder. The Web app waits for the new path.
    expect((await made).json<{ error: { code: string } }>().error.code).toBe("folder-not-found");
    expect(await foldersWith(id)).toEqual(["trip-plan"]);
    expect(existsSync(join(nest.path, path))).toBe(false);
  });

  test("waits for file creation to finish before renaming the page folder", async () => {
    const { path } = await pageWithText();
    const gate = held();
    let made = false;
    // Hold the turn after the file exists so we can check that the rename waits.
    class HeldQueue extends NestQueue {
      override share<T>(nestId: string, task: () => Promise<T>): Promise<T> {
        return super.share(nestId, async () => {
          const value = await task();
          made = true;
          await gate.promise;
          return value;
        });
      }
    }
    await heldApp({ moves: new HeldQueue() });
    const child = app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/create`,
      payload: { kind: "file", folder: path, name: "list.txt" },
    });
    // `inject` waits for a consumer. Call `then` to start the request without blocking.
    void child.then(() => undefined);
    while (!made) await Bun.sleep(5);
    const title = retitle(path, "Trip plan");
    expect(await answered(title)).toBe(false);
    gate.release();
    expect((await child).json<{ path: string }>()).toEqual({ path: `${path}/list.txt` });
    expect((await title).json()).toMatchObject({ path: "trip-plan", moved: true });
    expect(existsSync(join(nest.path, "trip-plan/list.txt"))).toBe(true);
  });

  test("runs a queued title save between an earlier text save and a later one", async () => {
    const one = await pageWithText();
    const two = await pageWithText();
    const gate = held();
    const order: string[] = [];
    const hold = heldRename("Never held");
    await heldApp({
      rename: async (...args) => {
        order.push("title");
        return hold.rename(...args);
      },
      save: async (...args) => {
        const typed = JSON.stringify(args[2].edits).includes("First save.")
          ? "first save"
          : "later save";
        order.push(typed);
        if (typed === "first save") await gate.promise;
        return savePageFile(...args);
      },
    });
    const first = save({
      path: one.path,
      id: one.id,
      revision: one.document.revision,
      edits: [insert(1, "First save.")],
    });
    while (order.length === 0) await Bun.sleep(5);
    const title = retitle(one.path, "Renamed");
    // Give the title request time to read the naming settings and enter the queue before sending
    // the next save.
    await Bun.sleep(50);
    const later = save({
      path: two.path,
      id: two.id,
      revision: two.document.revision,
      edits: [insert(1, "Later save.")],
    });
    expect(await answered(title)).toBe(false);
    expect(await answered(later)).toBe(false);
    gate.release();
    expect((await first).statusCode).toBe(200);
    expect((await title).statusCode).toBe(200);
    expect((await later).statusCode).toBe(200);
    expect(order).toEqual(["first save", "title", "later save"]);
    expect(await fileText("renamed")).toContain("First save.");
  });

  test("saves text on different pages concurrently", async () => {
    const one = await pageWithText();
    const two = await pageWithText();
    const gate = held();
    await heldApp({
      save: async (...args) => {
        if (JSON.stringify(args[2].edits).includes("Held.")) await gate.promise;
        return savePageFile(...args);
      },
    });
    const first = save({
      path: one.path,
      id: one.id,
      revision: one.document.revision,
      edits: [insert(1, "Held.")],
    });
    await Bun.sleep(20);
    const second = save({
      path: two.path,
      id: two.id,
      revision: two.document.revision,
      edits: [insert(1, "Free.")],
    });
    expect((await second).statusCode).toBe(200);
    expect(await answered(first)).toBe(false);
    gate.release();
    expect((await first).statusCode).toBe(200);
  });

  test("delays renaming a page until the restore from trash and the save finish", async () => {
    const { path, id, document } = await pageWithText();
    await moveToTrash(nest.path, path, { authority: "local-api" });
    const gate = held();
    let saving = false;
    await heldApp({
      save: async (...args) => {
        saving = true;
        await gate.promise;
        return savePageFile(...args);
      },
    });
    const restored = app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/document/restore`,
      payload: {
        path,
        id,
        startText: document.text,
        startBom: document.bom,
        edits: [insert(1, "Typed.")],
      },
    });
    void restored.then(() => undefined);
    while (!saving) await Bun.sleep(5);
    expect(existsSync(join(nest.path, path, "page.md"))).toBe(true);
    const title = retitle(path, "Trip plan");
    expect(await answered(title)).toBe(false);
    gate.release();
    expect((await restored).json()).toMatchObject({ status: "restored", path });
    expect((await title).json()).toMatchObject({ path: "trip-plan" });
    expect(await fileText("trip-plan")).toContain("Typed.");
  });

  /** Pause the upload of `name` into `folder` until `gate` releases the last bytes. */
  function heldUpload(folder: string, name: string, gate: Promise<void>) {
    const boundary = "----held-upload";
    const head =
      `--${boundary}\r\nContent-Disposition: form-data; name="plan"\r\n\r\n` +
      JSON.stringify({ folder }) +
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="path"\r\n\r\n${name}` +
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`;
    async function* body() {
      yield Buffer.from(`${head}first half `);
      await gate;
      yield Buffer.from(`second half\r\n--${boundary}--\r\n`);
    }
    return app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/uploads`,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: Readable.from(body()),
    });
  }

  /** Wait for the first bytes to reach a temporary file in `folder`. */
  async function arriving(folder: string) {
    const names = async () => readdir(join(nest.path, folder));
    while (!(await names()).some((name) => name !== "page.md")) await Bun.sleep(5);
  }

  test("saves a title while files are uploading to an unrelated folder", async () => {
    const { path, id } = await pageWithText();
    await mkdir(join(nest.path, "drop"));
    await heldApp({});
    const gate = held();
    const upload = heldUpload("drop", "slow.bin", gate.promise);
    await arriving("drop");
    expect((await retitle(path, "Trip plan")).statusCode).toBe(200);
    expect(await answered(upload)).toBe(false);
    gate.release();
    expect((await upload).statusCode).toBe(200);
    expect(await readFile(join(nest.path, "drop/slow.bin"), "utf8")).toBe("first half second half");
    expect(await foldersWith(id)).toEqual(["trip-plan"]);
  });

  test("waits for an upload to finish before moving the page and its new file together", async () => {
    const { path, id } = await pageWithText();
    await heldApp({});
    const gate = held();
    const upload = heldUpload(path, "photo.bin", gate.promise);
    await arriving(path);
    const title = retitle(path, "Trip plan");
    expect(await answered(title)).toBe(false);
    gate.release();
    expect((await upload).statusCode).toBe(200);
    expect((await title).statusCode).toBe(200);
    expect(await foldersWith(id)).toEqual(["trip-plan"]);
    expect(await readFile(join(nest.path, "trip-plan/photo.bin"), "utf8")).toBe(
      "first half second half",
    );
  });

  test.each([
    { folder: "trip-plan", taken: [] },
    { folder: "trip-plan-2", taken: ["trip-plan"] },
    // Core treats Trip-Plan and trip-plan as the same name.
    { folder: "trip-plan-3", taken: ["Trip-Plan", "trip-plan-2"] },
  ])("delays uploads into $folder until the page title is saved", async ({ folder, taken }) => {
    const { path, id } = await pageWithText();
    for (const name of taken) await mkdir(join(nest.path, name));
    await heldApp({});
    const gate = held();
    const reached = held();
    const removeFile = nodeFileSystem.removeFile!;
    // Pause the rename after copying the page into the new folder and before removing the original
    // file.
    const spy = spyOn(nodeFileSystem, "removeFile").mockImplementation(async (file) => {
      if (String(file).startsWith(join(nest.path, path))) {
        reached.release();
        await gate.promise;
      }
      return removeFile(file);
    });
    try {
      const title = retitle(path, "Trip plan");
      await reached.promise;
      const upload = heldUpload(folder, "photo.bin", Promise.resolve());
      expect(await answered(upload)).toBe(false);
      const during = await readdir(join(nest.path, folder));
      gate.release();
      expect((await title).json<unknown>()).toMatchObject({ path: folder, moved: true });
      expect(during).toEqual(["page.md"]);
      expect((await upload).statusCode).toBe(200);
      expect(await foldersWith(id)).toEqual([folder]);
    } finally {
      gate.release();
      spy.mockRestore();
    }
  });

  test("renames the page folder to trip-plan-2 while an upload into trip-plan continues", async () => {
    const { path } = await pageWithText();
    await mkdir(join(nest.path, "trip-plan"));
    await heldApp({});
    const gate = held();
    const upload = heldUpload("trip-plan", "slow.bin", gate.promise);
    await arriving("trip-plan");
    expect((await retitle(path, "Trip plan")).json<unknown>()).toMatchObject({
      path: "trip-plan-2",
      moved: true,
    });
    expect(await answered(upload)).toBe(false);
    gate.release();
    expect((await upload).statusCode).toBe(200);
  });
});
