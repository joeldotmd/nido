import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import {
  createId,
  createNidoPageDocument,
  executeContentTransfer,
  readTransferProgress,
  updateSettings,
} from "@nido/core";
import type {
  MovePreview,
  MovePreviewEdits,
  TransferProgressReport,
  UnfinishedTransfers,
} from "@nido/core/move-review";
import { buildSampleHome, nodeFileSystem, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { createMovePreviews } from "./move-previews.js";
import {
  ANOTHER_MOVE_RUNNING,
  ANOTHER_RUNNING_FOR_COPY,
  registerMoveRoutes,
} from "./move-routes.js";
import { NestQueue } from "./nest-queue.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";
import { registerTransferRoutes } from "./transfer-routes.js";
import { registerUploadRoutes } from "./upload-routes.js";

type Operation = "copies" | "moves";
type FileSystem = typeof nodeFileSystem;

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;
let planId = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-copies-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  planId = createId();
  await write("trip/page.md", createNidoPageDocument(planId, "# Trip\n", {}, "Trip"));
  await write("trip/itinerary.md", createNidoPageDocument(createId(), "[[trip]]\n"));
  await write("lists/links.md", "[[itinerary]]\n");
  await write("lists/solo.md", "solo\n");
  await write("box/keep.md", "keep\n");
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const at = (path: string) => join(nest.path, path);
const read = (path: string) => readFile(at(path), "utf8");
async function write(path: string, text: string) {
  await mkdir(dirname(at(path)), { recursive: true });
  await writeFile(at(path), text);
}

const post = (path: string, payload: object) =>
  app.inject({ method: "POST", url: `/v1/nests/${nest.id}/${path}`, payload });
const get = (path: string) => app.inject({ method: "GET", url: `/v1/nests/${nest.id}/${path}` });
const run = (id: string, operation: Operation = "copies") =>
  post(`${operation}/${id}/run`, { confirmed: true });

/** The reading a list of the Nest's top carries now. */
const reading = async () => String((await get("items?path=.")).headers[MOVE_COUNT_HEADER]);

/** Asks until the preview or the run has settled. */
async function settled(id: string, operation: Operation = "copies"): Promise<MovePreview> {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const state = (await get(`${operation}/${id}`)).json<MovePreview>();
    if (state.state !== "planning" && state.state !== "running") return state;
    await Bun.sleep(10);
  }
  throw new Error("It didn't settle");
}

async function preview(payload: object, operation: Operation = "copies"): Promise<MovePreview> {
  const started = await post(operation, payload);
  expect(started.statusCode).toBe(202);
  return settled(started.json<{ id: string }>().id, operation);
}

async function done(payload: object, operation: Operation = "copies"): Promise<MovePreview> {
  const { id } = await preview(payload, operation);
  expect((await run(id, operation)).statusCode).toBe(202);
  return settled(id, operation);
}

/** Saves a page's title, which renames its folder. */
async function retitle(path: string, title: string) {
  expect((await post("items/title", { path, title })).statusCode).toBe(200);
}

const pageId = (text: string) => /^ {2}id: (.+)$/mu.exec(text)?.[1];

/**
 * Register the move, copy, transfer, and upload routes with a shared queue. Use `fs` to control
 * transfer execution.
 */
async function appWithRun(fs: (id: string) => FileSystem): Promise<PathLog> {
  await app.close();
  app = createBareRoutesApp();
  const counts = new PathLog();
  const shared = {
    homePath,
    movingNests: new Set<string>(),
    idMaps: { forget() {} },
    counts,
    moves: new NestQueue(),
  };
  await registerMoveRoutes(app, {
    ...shared,
    previews: createMovePreviews(),
    execute: (plan, approval) => executeContentTransfer(plan, approval, { fs: fs(plan.id) }),
  });
  await registerTransferRoutes(app, shared);
  await registerUploadRoutes(app, shared);
  return counts;
}

const CHANGES = /^(write|append|mkdir|remove|rename|copy)/u;

/** Node's file system, with `before` called before each change. */
function changing(before: () => Promise<void>): FileSystem {
  return new Proxy(nodeFileSystem, {
    get(target, name) {
      const method: unknown = Reflect.get(target, name);
      if (typeof method !== "function" || !CHANGES.test(String(name))) return method;
      return async (...args: unknown[]): Promise<unknown> => {
        await before();
        return Reflect.apply(method, target, args);
      };
    },
  });
}

/** Fails the first change made once the run's record says `when`, and with `gone`, every later one. */
function stopping(id: string, when: (at: TransferProgressReport) => boolean, gone: boolean) {
  let stopped = false;
  return changing(async () => {
    if (stopped) {
      if (gone) throw new Error("simulated stop");
      return;
    }
    const progress = await readTransferProgress(nest.path, id);
    if (!progress || !when(progress)) return;
    stopped = true;
    throw new Error("simulated stop");
  });
}

describe("copying items within a Nest", () => {
  test("gives the copied page a new ID and leaves the original unchanged", async () => {
    const original = await read("trip/page.md");
    expect(await done({ from: "trip", to: "box/trip" })).toMatchObject({
      state: "complete",
      from: "trip",
      to: "box/trip",
    });
    expect(await read("trip/page.md")).toBe(original);
    const copied = pageId(await read("box/trip/page.md"));
    expect(copied).toBeDefined();
    expect(copied).not.toBe(planId);
    const found = async (id: string) =>
      (await app.inject({ method: "GET", url: `/v1/items/${id}` })).json<unknown>();
    expect(await found(planId)).toMatchObject({ summary: { path: "trip" } });
    expect(await found(copied!)).toMatchObject({ summary: { path: "box/trip" } });
  });

  test("numbers the folder name and page title when copying to the original path, even with Replace", async () => {
    await updateSettings(homePath, { set: { "files.duplicateNames": "replace" } });
    expect(await done({ from: "trip", to: "trip" })).toMatchObject({
      state: "complete",
      to: "trip (2)",
    });
    expect(await preview({ from: "trip", to: "trip", ifTaken: "replace" })).toMatchObject({
      state: "ready",
      to: "trip (3)",
    });
    expect(await read("trip (2)/page.md")).toContain("title: Trip (2)");
    expect(pageId(await read("trip/page.md"))).toBe(planId);
  });

  test("blocks a name conflict unless the request or setting specifies Keep both or Replace", async () => {
    await write("box/solo.md", "old\n");
    const elsewhere = { from: "lists/solo.md", to: "box/solo.md" };
    const beside = { from: "lists/solo.md", to: "lists/links.md" };
    for (const payload of [elsewhere, beside]) {
      expect(await preview(payload)).toMatchObject({
        state: "blocked",
        conflicts: [{ code: "target-exists", path: payload.to }],
      });
    }
    expect(await preview({ ...elsewhere, ifTaken: "keep-both" })).toMatchObject({
      state: "ready",
      to: "box/solo (2).md",
    });
    await updateSettings(homePath, { set: { "files.duplicateNames": "keep-both" } });
    expect(await preview(beside)).toMatchObject({ state: "ready", to: "lists/links (2).md" });
    expect(await done({ ...elsewhere, ifTaken: "replace" })).toMatchObject({
      state: "complete",
      to: "box/solo.md",
      replaced: { name: "solo.md", path: "box/solo.md" },
    });
    expect(await read("box/solo.md")).toBe("solo\n");
    expect(await read("lists/solo.md")).toBe("solo\n");
    expect(JSON.stringify((await get("trash")).json())).toContain("box/solo.md");
  });

  test("rejects copies of the Nest root and copies of a folder into itself or a subfolder", async () => {
    await mkdir(at("trip/inner"));
    for (const to of ["trip/copy", "trip/inner/trip"]) {
      expect(await preview({ from: "trip", to })).toMatchObject({
        state: "blocked",
        conflicts: [{ code: "source-target-overlap" }],
      });
    }
    expect(await preview({ from: ".", to: "." })).toMatchObject({ state: "blocked" });
  });

  test("previews link edits outside the copy and writes them only when the copy runs", async () => {
    const ready = await preview({ from: "trip", to: "box/trip" });
    if (ready.state !== "ready") throw new Error(`Not ready: ${JSON.stringify(ready)}`);
    const files = ready.review.files.map((file) => file.path);
    expect(files).toContain("lists/links.md");
    expect(await readdir(at("box"))).toEqual(["keep.md"]);
    expect(await read("lists/links.md")).toBe("[[itinerary]]\n");
    const edits = await get(`copies/${ready.id}/edits?file=lists%2Flinks.md`);
    const [edit] = edits.json<MovePreviewEdits>().edits;
    expect(edit).toMatchObject({ before: "[[itinerary]]", after: "[[trip/itinerary]]" });

    await run(ready.id);
    expect(await settled(ready.id)).toMatchObject({ state: "complete" });
    expect(await read("lists/links.md")).toBe("[[trip/itinerary]]\n");
  });

  test("returns 404 when a move route receives a copy ID or a copy route receives a move ID", async () => {
    const copy = await preview({ from: "trip", to: "box/trip" });
    const move = await preview({ from: "trip", to: "box/trip" }, "moves");
    for (const answer of [
      await get(`moves/${copy.id}`),
      await get(`moves/${copy.id}/edits?file=lists%2Flinks.md`),
      await run(copy.id, "moves"),
      await get(`copies/${move.id}`),
      await get(`copies/${move.id}/edits?file=lists%2Flinks.md`),
      await run(move.id),
    ]) {
      expect(answer.statusCode).toBe(404);
      expect(answer.json<unknown>()).toEqual({ error: { code: "move-not-found" } });
    }
  });

  test("keeps the original path valid for earlier listings and rejects the replaced item's path", async () => {
    await write("box/solo.md", "old\n");
    const seen = await reading();
    await done({ from: "lists/solo.md", to: "box/solo.md", ifTaken: "replace" });
    const next = { to: "box/again.md", toSeen: seen, fromSeen: seen };
    expect(await preview({ ...next, from: "lists/solo.md" })).toMatchObject({ state: "ready" });
    const replaced = await post("copies", { ...next, from: "box/solo.md" });
    expect(replaced.statusCode).toBe(409);
    expect(replaced.json()).toMatchObject({ error: { code: "item-gone" } });
  });

  test("follows a moved item and copies it into the renamed destination folder", async () => {
    const seen = await reading();
    await done({ from: "lists/solo.md", to: "box/moved.md" }, "moves");
    await retitle("trip", "Journey");
    const folder = (await readdir(nest.path)).find((name) => /^journey$/iu.test(name))!;
    expect(
      await done({ from: "lists/solo.md", fromSeen: seen, to: "trip/solo.md", toSeen: seen }),
    ).toMatchObject({ state: "complete", from: "box/moved.md", to: `${folder}/solo.md` });
    expect(await read(`${folder}/solo.md`)).toBe("solo\n");
    expect(await read("box/moved.md")).toBe("solo\n");
  });

  test("refuses Replace and leaves the existing file in place if the destination folder moved", async () => {
    await write("trip/solo.md", "old\n");
    const seen = await reading();
    await done({ from: "trip", to: "box/trip" }, "moves");
    expect(
      await preview({
        from: "lists/solo.md",
        fromSeen: seen,
        to: "trip/solo.md",
        toSeen: seen,
        ifTaken: "replace",
      }),
    ).toMatchObject({ state: "failed", error: { code: "reading-stale" } });
    expect(await read("box/trip/solo.md")).toBe("old\n");
  });

  test("keeps the copy beside a moved item and numbers it from the current name when both paths match", async () => {
    const seen = await reading();
    await done({ from: "lists/solo.md", to: "box/renamed.md" }, "moves");
    const from = { from: "lists/solo.md", fromSeen: seen, toSeen: seen };
    expect(await done({ ...from, to: "lists/solo.md" })).toMatchObject({
      state: "complete",
      to: "box/renamed (2).md",
    });
    expect(await preview({ ...from, to: "lists/second.md" })).toMatchObject({
      state: "ready",
      to: "box/second.md",
    });
  });

  test("copies to the requested folder when toSeen is newer than the move", async () => {
    const seen = await reading();
    await done({ from: "lists/solo.md", to: "box/moved.md" }, "moves");
    const from = { from: "lists/solo.md", fromSeen: seen, toSeen: await reading() };
    for (const to of ["lists/solo.md", "lists/second.md"]) {
      expect(await done({ ...from, to })).toMatchObject({
        state: "complete",
        from: "box/moved.md",
        to,
      });
      expect(await read(to)).toBe("solo\n");
    }
    // The original already left `lists`. Follow `lists` from `toSeen` to its new location.
    await done({ from: "lists", to: "box/lists" }, "moves");
    expect(await preview({ ...from, to: "lists/third.md" })).toMatchObject({
      state: "ready",
      from: "box/moved.md",
      to: "box/lists/third.md",
    });
  });

  test("prevents copying an item edited or moved to trash after the preview", async () => {
    const edited = await preview({ from: "lists/solo.md", to: "box/solo.md" });
    await write("lists/solo.md", "edited\n");
    await run(edited.id);
    expect(await settled(edited.id)).toMatchObject({
      state: "blocked",
      conflicts: [{ code: "stale-source", reason: "source-changed" }],
    });
    const trashed = await preview({ from: "lists/solo.md", to: "box/solo.md" });
    expect((await post("trash", { path: "lists/solo.md" })).statusCode).toBeLessThan(300);
    await run(trashed.id);
    expect(await settled(trashed.id)).toMatchObject({
      state: "failed",
      error: { code: "move-paths-changed", message: expect.stringContaining("copy") },
    });
    expect(await readdir(at("box"))).toEqual(["keep.md"]);
  });

  test("runs a preview only once and blocks a second preview from overwriting the first copy", async () => {
    const own = { from: "lists/solo.md", to: "lists/solo.md" };
    const first = await preview(own);
    const second = await preview(own);
    const [once, twice] = await Promise.all([run(first.id), run(first.id)]);
    expect([once.statusCode, twice.statusCode].sort()).toEqual([202, 409]);
    expect([once, twice].find((answer) => answer.statusCode === 409)!.json<unknown>()).toEqual({
      error: { code: "move-already-run" },
    });
    expect(await settled(first.id)).toMatchObject({ state: "complete", to: "lists/solo (2).md" });
    await write("lists/solo (2).md", "mine\n");
    await run(second.id);
    expect(await settled(second.id)).toMatchObject({
      state: "blocked",
      conflicts: [{ code: "stale-target", reason: "target-taken" }],
    });
    expect(await read("lists/solo (2).md")).toBe("mine\n");
    expect((await readdir(at("lists"))).sort()).toEqual(["links.md", "solo (2).md", "solo.md"]);
  });

  test("rejects a request based on a listing from before the API restarted", async () => {
    const seen = await reading();
    await app.close();
    app = await createSignedInApp({ homePath });
    const refused = await post("copies", { from: "trip", fromSeen: seen, to: "box/trip" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: "reading-stale" } });
  });

  test("prevents a move and a copy from running together in the same Nest", async () => {
    let reached = () => {};
    let release = () => {};
    let held = false;
    let inside = Promise.resolve();
    let open = Promise.resolve();
    await appWithRun(() =>
      changing(async () => {
        if (held) return;
        held = true;
        reached();
        await open;
      }),
    );
    for (const [running, waiting, message] of [
      ["copies", "moves", ANOTHER_MOVE_RUNNING],
      ["moves", "copies", ANOTHER_RUNNING_FOR_COPY],
    ] as const) {
      const first = await preview({ from: "lists/solo.md", to: `box/${running}.md` }, running);
      const second = await preview({ from: "trip", to: `box/${waiting}` }, waiting);
      held = false;
      inside = new Promise((resolve) => (reached = resolve));
      open = new Promise((resolve) => (release = resolve));
      expect((await run(first.id, running)).statusCode).toBe(202);
      await inside;
      const refused = await run(second.id, waiting);
      expect(refused.statusCode).toBe(409);
      expect(refused.json<unknown>()).toEqual({ error: { code: "move-running", message } });
      release();
      expect(await settled(first.id, running)).toMatchObject({ state: "complete" });
    }
  });

  /** Upload `new.bin` to `folder`, wait for `gate` between chunks, and return the HTTP status. */
  function uploadTo(folder: string, gate: Promise<void>): Promise<number> {
    const part = (rest: string) => `--held\r\nContent-Disposition: form-data; ${rest}`;
    async function* body() {
      yield Buffer.from(
        part(`name="plan"\r\n\r\n${JSON.stringify({ folder })}\r\n`) +
          part(`name="path"\r\n\r\nnew.bin\r\n`) +
          part(`name="file"; filename="new.bin"\r\n\r\nfirst `),
      );
      await gate;
      yield Buffer.from("second\r\n--held--\r\n");
    }
    return app
      .inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/uploads`,
        headers: { "content-type": "multipart/form-data; boundary=held" },
        payload: Readable.from(body()),
      })
      .then((answer) => answer.statusCode);
  }

  /**
   * Pauses the upload of `new.bin` until `gate` resolves. Returns once the temporary file appears
   * in `folder`.
   */
  async function heldUpload(folder: string, gate: Promise<void>) {
    const before = (await readdir(at(folder))).length;
    const answered = uploadTo(folder, gate);
    while ((await readdir(at(folder))).length === before) await Bun.sleep(5);
    return { answered };
  }

  test("waits for the upload and requires a fresh preview to copy the complete file", async () => {
    for (const previewed of ["before", "during"]) {
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const folder = previewed === "before" ? "trip" : "lists";
      const payload = { from: folder, to: `box/${folder}` };
      const early = previewed === "before" ? await preview(payload) : null;
      const upload = await heldUpload(folder, gate);
      const { id } = early ?? (await preview(payload));
      expect((await run(id)).statusCode).toBe(202);
      await Bun.sleep(100);
      expect((await get(`copies/${id}`)).json<MovePreview>().state).toBe("running");
      release();
      expect(await upload.answered).toBe(200);
      expect(await settled(id)).toMatchObject({ state: "blocked" });
      expect(await readdir(at("box"))).not.toContain(folder);
      expect(await done(payload)).toMatchObject({ state: "complete" });
      expect((await readdir(at(`box/${folder}`))).sort()).toEqual(
        (await readdir(at(folder))).sort(),
      );
      expect(await read(`box/${folder}/new.bin`)).toBe("first second");
    }
  });

  test("delays uploads into the new folder until the copy finishes", async () => {
    let reached = () => {};
    let release = () => {};
    const inside = new Promise<void>((resolve) => (reached = resolve));
    const open = new Promise<void>((resolve) => (release = resolve));
    // Pause after creating the destination folder and before copying the first file.
    await appWithRun(() =>
      changing(async () => {
        if (!(await nodeFileSystem.stat(at("box/trip")))) return;
        reached();
        await open;
      }),
    );
    const { id } = await preview({ from: "trip", to: "box/trip" });
    expect((await run(id)).statusCode).toBe(202);
    await inside;
    const upload = uploadTo("box/trip", Promise.resolve());
    await Bun.sleep(200);
    const during = await readdir(at("box/trip"));
    release();
    expect(await settled(id)).toMatchObject({ state: "complete" });
    expect(during).toEqual([]);
    expect(await upload).toBe(200);
    expect((await readdir(at("box/trip"))).sort()).toEqual(["itinerary.md", "new.bin", "page.md"]);
  });

  test("invalidates only the destination path for earlier listings when a copy rolls back", async () => {
    const copying = ({ stage, entries }: TransferProgressReport) =>
      stage === "copying" && entries.copied > 0;
    const counts = await appWithRun((id) => stopping(id, copying, false));
    const seen = counts.label(nest.id);
    expect(await done({ from: "trip", to: "box/trip" })).toMatchObject({
      state: "interrupted",
      recovery: "rolled-back",
    });
    expect(await readdir(at("box"))).toEqual(["keep.md"]);
    expect(counts.follow(nest.id, "trip", seen)).toBe("trip");
    expect(() => counts.follow(nest.id, "box/trip", seen)).toThrow(
      expect.objectContaining({ code: "item-gone" }),
    );
  });

  test("lists an interrupted copy and finishes updating its links during recovery", async () => {
    const linking = ({ stage }: TransferProgressReport) => stage === "updating-links";
    const counts = await appWithRun((id) => stopping(id, linking, true));
    const seen = counts.label(nest.id);
    const stopped = await done({ from: "trip", to: "box/trip" });
    expect(stopped).toMatchObject({ state: "interrupted", recovery: "required" });
    expect(counts.follow(nest.id, "trip", seen)).toBe("trip");
    expect(() => counts.follow(nest.id, "box/trip", seen)).toThrow(
      expect.objectContaining({ code: "reading-stale" }),
    );
    const unfinished = async () => (await get("transfers")).json<UnfinishedTransfers>().transfers;
    expect(await unfinished()).toMatchObject([
      { id: stopped.id, operation: "copy", sourcePath: "trip", targetPath: "box/trip" },
    ]);
    expect((await post(`transfers/${stopped.id}/recover`, {})).statusCode).toBe(202);
    for (let tries = 0; tries < 500 && (await unfinished()).length > 0; tries += 1) {
      await Bun.sleep(10);
    }
    expect(await unfinished()).toEqual([]);
    expect(await read("lists/links.md")).toBe("[[trip/itinerary]]\n");
    expect(pageId(await read("trip/page.md"))).toBe(planId);
  });
});
