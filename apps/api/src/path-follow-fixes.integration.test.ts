import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createItem, createPageHeadCache, renamePage, updateSettings } from "@nido/core";
import type { MovePreview } from "@nido/core/move-review";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { errorReply } from "./error-reply.js";
import { registerItemRoutes } from "./item-routes.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { NestQueue } from "./nest-queue.js";
import { registerPageTitleRoutes } from "./page-title-routes.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";

/** Exercise requests that reuse paths after a move, replacement, or interrupted operation. */

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;
let base = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-path-fixes-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath });
  base = `/v1/nests/${nest.id}`;
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const label = (answer: { headers: Record<string, unknown> }) =>
  String(answer.headers[MOVE_COUNT_HEADER]);
const send = (method: "GET" | "POST", url: string, payload?: object) =>
  app.inject({ method, url: `${base}${url}`, ...(payload && { payload }) });
const reading = async () => label(await send("GET", "/items?path=."));
const exists = (path: string) =>
  stat(join(nest.path, path)).then(
    () => true,
    () => false,
  );
const code = (answer: { json<T>(): T }) => answer.json<{ error: { code: string } }>().error.code;

/** Create a folder for each null value and a file containing the given text for each string. */
async function make(files: Record<string, string | null>) {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) await mkdir(join(nest.path, path), { recursive: true });
    else await writeFile(join(nest.path, path), text);
  }
}

/** Start a move and poll until planning ends. The move may already be complete. */
async function preview(payload: object): Promise<MovePreview & { id: string }> {
  const started = await send("POST", "/moves", payload);
  expect(started.statusCode).toBe(202);
  const { id } = started.json<{ id: string }>();
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const state = (await send("GET", `/moves/${id}`)).json<MovePreview>();
    if (state.state !== "planning") return { ...state, id };
    await Bun.sleep(10);
  }
  throw new Error("The preview didn't finish");
}

/** Confirm the plan and poll until the move stops running. */
async function run(id: string): Promise<MovePreview> {
  expect((await send("POST", `/moves/${id}/run`, { confirmed: true })).statusCode).toBe(202);
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const state = (await send("GET", `/moves/${id}`)).json<MovePreview>();
    if (state.state !== "running") return state;
    await Bun.sleep(10);
  }
  throw new Error("The move didn't finish");
}

describe("Problem 1: restoring an open page", () => {
  test("isn't refused when its folder went to the trash, or after a restart", async () => {
    const trip = (await createItem(nest.path, { kind: "page", folder: ".", name: "Trip" })).path;
    const notes = (await createItem(nest.path, { kind: "page", folder: trip, name: "Notes" })).path;
    const found = await send("GET", `/items/by-path?path=${notes}`);
    const { id } = found.json<{ id: string }>();
    const seen = label(found);
    expect((await send("POST", "/trash", { path: trip, seen })).statusCode).toBe(200);
    const restore = (with_: string) =>
      send("POST", "/items/document/restore", {
        path: notes,
        seen: with_,
        id,
        startText: "",
        startBom: false,
        edits: [],
      });
    const back = await restore(seen);
    expect(back.statusCode).toBe(201);
    expect(await exists(notes)).toBe(true);
    await rm(join(nest.path, trip), { recursive: true });
    const afterRestart = await restore(new PathLog().label(nest.id));
    expect(afterRestart.statusCode).toBe(201);
  });
});

describe("Problem 2: a rename after a move elsewhere", () => {
  test("stays in the folder the item is in now, and never replaces a taken name", async () => {
    await make({ shelf: null, other: null, "shelf/a.txt": "a", "other/b.txt": "b" });
    const seen = await reading();
    const moved = await preview({
      from: "shelf/a.txt",
      fromSeen: seen,
      to: "other/a.txt",
      toSeen: seen,
    });
    expect((await run(moved.id)).state).toBe("complete");

    await updateSettings(homePath, { set: { "files.duplicateNames": "replace" } });
    const taken = await preview({
      from: "shelf/a.txt",
      fromSeen: seen,
      to: "shelf/b.txt",
      toSeen: seen,
    });
    expect([taken.state, taken.to]).toEqual(["blocked", "other/b.txt"]);
    expect(await readFile(join(nest.path, "other/b.txt"), "utf8")).toBe("b");

    const renamed = await preview({
      from: "shelf/a.txt",
      fromSeen: seen,
      to: "shelf/c.txt",
      toSeen: seen,
    });
    expect(renamed.to).toBe("other/c.txt");
    expect((await run(renamed.id)).state).toBe("complete");
    expect([await exists("other/c.txt"), await exists("shelf/c.txt")]).toEqual([true, false]);
  });
});

describe("Problem 4: a move's run", () => {
  test("isn't refused when another move put an item into the same folder", async () => {
    await make({ x: null, "a.txt": "a", "b.txt": "b" });
    const seen = await reading();
    const first = await preview({ from: "a.txt", fromSeen: seen, to: "x/a.txt", toSeen: seen });
    const second = await preview({ from: "b.txt", fromSeen: seen, to: "x/b.txt", toSeen: seen });
    expect((await run(first.id)).state).toBe("complete");
    expect((await run(second.id)).state).toBe("complete");
    expect([await exists("x/a.txt"), await exists("x/b.txt")]).toEqual([true, true]);
  });

  test("isn't refused by a change elsewhere when moving to the Nest's top", async () => {
    await make({ x: null, "x/a.txt": "a", "c.txt": "c" });
    const seen = await reading();
    const up = await preview({ from: "x/a.txt", fromSeen: seen, to: "a.txt", toSeen: seen });
    expect((await send("POST", "/trash", { path: "c.txt", seen })).statusCode).toBe(200);
    expect((await run(up.id)).state).toBe("complete");
  });

  test("is refused when the plan's item moved after it was planned", async () => {
    await make({ x: null, y: null, "a.txt": "a" });
    const seen = await reading();
    const planned = await preview({ from: "a.txt", fromSeen: seen, to: "x/a.txt", toSeen: seen });
    const other = await preview({ from: "a.txt", fromSeen: seen, to: "y/a.txt", toSeen: seen });
    expect((await run(other.id)).state).toBe("complete");
    const refused = await run(planned.id);
    expect(refused).toMatchObject({ state: "failed", error: { code: "move-paths-changed" } });
    expect(await exists("y/a.txt")).toBe(true);
  });
});

describe("Problem 6: title saves queued behind a long change, and reads during it", () => {
  test("every title is saved in order, and reads answer at once", async () => {
    const counts = new PathLog();
    const hub = createNestChangeHub();
    const headCache = createPageHeadCache();
    const catalogs = createKeptCatalogs(hub, headCache, counts);
    const idMaps = createKeptIdMaps(hub, catalogs, counts);
    let release = () => {};
    const gate = new Promise<void>((done) => (release = done));
    let held = false;
    let reached = () => {};
    const inRename = new Promise<void>((done) => (reached = done));
    await app.close();
    app = createBareRoutesApp();
    app.setErrorHandler((error, _request, reply) => {
      const { status, body } = errorReply(error);
      return reply.code(status).send(body);
    });
    app.addHook("preClose", async () => hub.close());
    await registerItemRoutes(app, { homePath, headCache, idMaps, catalogs, counts });
    await registerPageTitleRoutes(app, {
      homePath,
      idMaps,
      moves: new NestQueue(),
      counts,
      rename: async (...args) => {
        if (!held) {
          held = true;
          reached();
          await gate;
        }
        return renamePage(...args);
      },
    });
    const page = async (folder: string, name: string) =>
      (await createItem(nest.path, { kind: "page", folder, name })).path;
    const other = await page(".", "Other");
    const shelf = await page(".", "Shelf");
    const box = await page(shelf, "Box");
    const leaf = await page(box, "Page");
    const seen = await reading();
    const title = (path: string, text: string) =>
      send("POST", "/items/title", { path, seen, title: text });

    const long = title(other, "Elsewhere");
    await inRename;
    const saves = [title(shelf, "Rack"), title(leaf, "Leaf"), title(box, "Crate")];
    const started = Date.now();
    const list = await send("GET", "/items?path=.");
    expect(list.statusCode).toBe(200);
    expect(Date.now() - started).toBeLessThan(2000);
    release();
    await long;
    const answers = await Promise.all(saves);
    expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200, 200]);
    expect(await exists("rack/crate/leaf")).toBe(true);
  });
});

describe("Problem 7: every replaced item leaves an entry", () => {
  test("a Replace move refuses the old row of the item it replaced", async () => {
    await make({ x: null, "a.txt": "new", "x/a.txt": "old" });
    const seen = await reading();
    const replace = await preview({
      from: "a.txt",
      fromSeen: seen,
      to: "x/a.txt",
      toSeen: seen,
      ifTaken: "replace",
    });
    expect((await run(replace.id)).state).toBe("complete");
    const old = await send("POST", "/trash", { path: "x/a.txt", seen });
    expect([old.statusCode, code(old)]).toEqual([409, "item-gone"]);
    expect(await readFile(join(nest.path, "x/a.txt"), "utf8")).toBe("new");
  });

  test("a Merge upload refuses the old row of each file it replaced", async () => {
    await make({ photos: null, "photos/a.png": "old" });
    const seen = await reading();
    const form = new FormData();
    form.append(
      "plan",
      JSON.stringify({ folder: ".", folderSeen: seen, choices: { photos: "merge" } }),
    );
    form.append("path", "photos/a.png");
    form.append("file", new Blob(["new"]), "a.png");
    const encoded = new Response(form);
    const contentType = encoded.headers.get("content-type")!;
    const uploaded = await app.inject({
      method: "POST",
      url: `${base}/uploads`,
      headers: { "content-type": contentType },
      payload: Buffer.from(await encoded.arrayBuffer()),
    });
    expect(uploaded.statusCode).toBe(200);
    const old = await send("POST", "/items/delete", {
      path: "photos/a.png",
      seen,
      confirmed: true,
    });
    expect([old.statusCode, code(old)]).toEqual([409, "item-gone"]);
    expect(await readFile(join(nest.path, "photos/a.png"), "utf8")).toBe("new");
  });

  test("a refused upload logs nothing, so the row being asked about still works", async () => {
    await make({ "a.txt": "old" });
    const seen = await reading();
    const form = new FormData();
    form.append("plan", JSON.stringify({ folder: ".", folderSeen: seen }));
    form.append("path", "a.txt");
    form.append("file", new Blob(["new"]), "a.txt");
    const encoded = new Response(form);
    const uploaded = await app.inject({
      method: "POST",
      url: `${base}/uploads`,
      headers: { "content-type": encoded.headers.get("content-type")! },
      payload: Buffer.from(await encoded.arrayBuffer()),
    });
    expect(code(uploaded)).toBe("upload-clash");
    expect(await reading()).toBe(seen);
  });
});

describe("Limit 3: following never turns a refusal into a Replace", () => {
  test("a Move or an upload into a renamed folder doesn't replace what has the name there", async () => {
    await updateSettings(homePath, { set: { "files.duplicateNames": "replace" } });
    await make({ shelf: null, "shelf/a.txt": "old", "a.txt": "new", "c.txt": "c" });
    const seen = await reading();
    const renamed = await preview({ from: "shelf", fromSeen: seen, to: "rack", toSeen: seen });
    expect((await run(renamed.id)).state).toBe("complete");

    const taken = await preview({ from: "a.txt", fromSeen: seen, to: "shelf/a.txt", toSeen: seen });
    expect(taken).toMatchObject({ state: "failed", error: { code: "reading-stale" } });
    const free = await preview({ from: "c.txt", fromSeen: seen, to: "shelf/c.txt", toSeen: seen });
    expect((await run(free.id)).state).toBe("complete");
    expect(await exists("rack/c.txt")).toBe(true);

    for (const choices of [{ "a.txt": "replace" }, {}]) {
      const form = new FormData();
      form.append("plan", JSON.stringify({ folder: "shelf", folderSeen: seen, choices }));
      form.append("path", "a.txt");
      form.append("file", new Blob(["upload"]), "a.txt");
      const encoded = new Response(form);
      const uploaded = await app.inject({
        method: "POST",
        url: `${base}/uploads`,
        headers: { "content-type": encoded.headers.get("content-type")! },
        payload: Buffer.from(await encoded.arrayBuffer()),
      });
      expect(code(uploaded)).toBe(choices["a.txt" as never] ? "reading-stale" : "upload-clash");
    }
    expect(await readFile(join(nest.path, "rack/a.txt"), "utf8")).toBe("old");
  });
});

describe("Problem 3: Replace applies only to the item in the original question", () => {
  const text = (path: string) => readFile(join(nest.path, path), "utf8");
  const trashed = async () =>
    (await send("GET", "/trash"))
      .json<{ entries: { path: string }[] }>()
      .entries.map(({ path }) => path);

  beforeEach(async () => {
    await make({ shelf: null, spare: null, "a.txt": "new", "shelf/a.txt": "asked" });
    await make({ "spare/a.txt": "other" });
  });

  const move = async (from: string, to: string) =>
    expect((await run((await preview({ from, to })).id)).state).toBe("complete");

  /**
   * While the question is open, another window moves the original file away and puts a different
   * file in its place.
   */
  const swap = async () => {
    await move("shelf/a.txt", "shelf/asked.txt");
    await move("spare/a.txt", "shelf/a.txt");
  };

  async function upload(plan: object) {
    const form = new FormData();
    form.append("plan", JSON.stringify({ folder: "shelf", ...plan }));
    form.append("path", "a.txt");
    form.append("file", new Blob(["new"]), "a.txt");
    const encoded = new Response(form);
    return app.inject({
      method: "POST",
      url: `${base}/uploads`,
      headers: { "content-type": encoded.headers.get("content-type")! },
      payload: Buffer.from(await encoded.arrayBuffer()),
    });
  }

  for (const route of ["moves", "copies"]) {
    test(`${route} require a new Replace choice if a different file takes the name`, async () => {
      const ask = async (more: object = {}) => {
        const body = { from: "a.txt", to: "shelf/a.txt", ...more };
        const { id } = (await send("POST", `/${route}`, body)).json<{ id: string }>();
        for (;;) {
          const answer = await send("GET", `/${route}/${id}`);
          const { state } = answer.json<MovePreview>();
          if (state !== "planning") return { id, state, answer, seen: label(answer) };
          await Bun.sleep(10);
        }
      };
      const first = await ask();
      expect(first.state).toBe("blocked");
      await swap();
      const replace = { ifTaken: "replace", taken: "shelf/a.txt" };
      const second = await ask({ ...replace, takenSeen: first.seen });
      expect(second.answer.json<MovePreview>()).toMatchObject({
        state: "blocked",
        conflicts: [{ code: "target-exists" }],
      });
      expect(await trashed()).toEqual([]);
      const third = await ask({ ...replace, takenSeen: second.seen });
      expect(third.state).toBe("ready");
      await send("POST", `/${route}/${third.id}/run`, { confirmed: true });
      while ((await send("GET", `/${route}/${third.id}`)).json<MovePreview>().state === "running") {
        await Bun.sleep(10);
      }
      expect([await text("shelf/a.txt"), await text("shelf/asked.txt")]).toEqual(["new", "asked"]);
      expect(await trashed()).toEqual(["shelf/a.txt"]);
    });
  }

  for (const setting of ["ask", "replace"] as const) {
    test(`asks again before replacing a different file during upload when files.duplicateNames is ${setting}`, async () => {
      await updateSettings(homePath, { set: { "files.duplicateNames": setting } });
      const items = [{ name: "a.txt", kind: "file" }];
      const asked = await send("POST", "/uploads/clashes", { folder: "shelf", items });
      await swap();
      const replace = (seen: string) =>
        upload({ choices: { "a.txt": "replace" }, takenSeen: { "a.txt": seen } });
      const again = await replace(label(asked));
      expect([again.statusCode, code(again)]).toEqual([409, "upload-clash"]);
      expect(await text("shelf/a.txt")).toBe("other");
      expect((await replace(label(again))).statusCode).toBe(200);
      expect([await text("shelf/a.txt"), await text("shelf/asked.txt")]).toEqual(["new", "asked"]);
    });
  }

  test("asks again before restoring over a different file", async () => {
    const binned = await send("POST", "/trash", { path: "shelf/a.txt" });
    const { entry } = binned.json<{ entry: { id: string } }>();
    await make({ "shelf/a.txt": "asked" });
    const restore = (body: object) => send("POST", `/trash/${entry.id}/restore`, body);
    const asked = await restore({});
    expect(code(asked)).toBe("name-taken");
    await swap();
    const again = await restore({ ifTaken: "replace", takenSeen: label(asked) });
    expect([again.statusCode, code(again)]).toEqual([409, "name-taken"]);
    expect(await text("shelf/a.txt")).toBe("other");
    const replaced = await restore({ ifTaken: "replace", takenSeen: label(again) });
    expect(replaced.statusCode).toBe(200);
    expect(await text("shelf/asked.txt")).toBe("asked");
    expect(await trashed()).toEqual(["shelf/a.txt"]);
  });

  test("uploads without asking again if the name is now free", async () => {
    const first = await send("POST", "/uploads/clashes", {
      folder: "shelf",
      items: [{ name: "a.txt", kind: "file" }],
    });
    await move("shelf/a.txt", "shelf/asked.txt");
    const takenSeen = { "a.txt": label(first) };
    expect((await upload({ choices: { "a.txt": "replace" }, takenSeen })).statusCode).toBe(200);
    expect(await text("shelf/asked.txt")).toBe("asked");
  });
});

describe("Problem 10: a move that's already done", () => {
  test("answers that it's done instead of asking about a taken name", async () => {
    await make({ shelf: null, other: null, "shelf/a.txt": "a" });
    const seen = await reading();
    const first = await preview({
      from: "shelf/a.txt",
      fromSeen: seen,
      to: "other/a.txt",
      toSeen: seen,
    });
    expect((await run(first.id)).state).toBe("complete");
    const again = await preview({
      from: "shelf/a.txt",
      fromSeen: seen,
      to: "other/a.txt",
      toSeen: seen,
    });
    expect([again.state, again.from, again.to]).toEqual(["complete", "other/a.txt", "other/a.txt"]);
    expect(await exists("other/a (2).txt")).toBe(false);
  });
});

describe("Problem 12: a finished move's answer", () => {
  test("keeps the reading from when it ended", async () => {
    await make({ x: null, "a.txt": "a", "b.txt": "b" });
    const seen = await reading();
    const moved = await preview({ from: "a.txt", fromSeen: seen, to: "x/a.txt", toSeen: seen });
    await run(moved.id);
    const ended = label(await send("GET", `/moves/${moved.id}`));
    expect(ended).toBe(await reading());
    await send("POST", "/trash", { path: "b.txt", seen: ended });
    expect(label(await send("GET", `/moves/${moved.id}`))).toBe(ended);
    expect(await reading()).not.toBe(ended);
  });
});
