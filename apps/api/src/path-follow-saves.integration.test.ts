import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createPageHeadCache } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import Fastify, { type FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { registerCollectionSettingsRoutes } from "./collection-settings-routes.js";
import { errorReply } from "./error-reply.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { NestQueue } from "./nest-queue.js";
import { registerPageFieldRoutes } from "./page-field-routes.js";
import { createPageQueue } from "./page-queue.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";

/**
 * Save using the path and move count from before a move. Check that the edits reach the moved pages
 * and leave their replacements alone.
 */

const TASKS = [
  "---",
  "title: Tasks",
  "nido:",
  "  schema: nido.page.v1",
  "  collection:",
  "    fields:",
  "      status:",
  "        type: status",
  "        choices:",
  "          - {name: Not started, group: to-do}",
  "    views:",
  "      - {name: All, layout: table}",
  "---",
  "# Tasks",
  "",
].join("\n");
const LOGIN = [
  "---",
  "title: Fix login",
  "nido:",
  "  schema: nido.page.v1",
  "  id: 0198c5a8-0000-7000-8000-000000000001",
  "  fields:",
  "    effort: {type: number}",
  "status: Not started",
  "---",
  "Text.",
  "",
].join("\n");
const OTHER = "---\ntitle: Another page\n---\n";
const ADD_COST = { kind: "add", name: "cost", type: "number" };
const ADD_BOARD = { kind: "add-view", view: { name: "Board", layout: "board" } };

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-follow-saves-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  await write("Work/Tasks/page.md", TASKS);
  await write("Work/Tasks/login/page.md", LOGIN);
  await write("Work/page.md", "---\ntitle: Work\n---\n");
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function write(path: string, text: string) {
  await mkdir(dirname(join(nest.path, path)), { recursive: true });
  await writeFile(join(nest.path, path), text);
}
const read = (path: string) => readFile(join(nest.path, path), "utf8");
const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex");
const post = (route: string, payload: object) =>
  app.inject({ method: "POST", url: `/v1/nests/${nest.id}/items/${route}`, payload });

/** Read the current move count from the Nest's item list. */
async function reading(): Promise<string> {
  const list = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/items?path=.` });
  return String(list.headers[MOVE_COUNT_HEADER]);
}

async function retitle(path: string, title: string): Promise<string> {
  const saved = await post("title", { path, title });
  expect(saved.statusCode).toBe(200);
  return saved.json<{ path: string }>().path;
}

/**
 * Rename Work to Jobs, put replacement pages at both old paths, and return the count from before
 * the move.
 */
async function moveAbove(): Promise<string> {
  const seen = await reading();
  expect(await retitle("Work", "Jobs")).toBe("jobs");
  await write("Work/Tasks/page.md", OTHER);
  await write("Work/Tasks/login/page.md", OTHER);
  return seen;
}

async function oldPathsAreUntouched() {
  expect(await read("Work/Tasks/page.md")).toBe(OTHER);
  expect(await read("Work/Tasks/login/page.md")).toBe(OTHER);
}

describe("Saves from a list read before a move", () => {
  test("a value, a page's own field and a Collection's view reach the page after a folder above it moved", async () => {
    const seen = await moveAbove();
    const login = { path: "Work/Tasks/login", seen, revision: revisionOf(LOGIN) };
    const value = await post("fields/value", { ...login, name: "effort", value: 3 });
    expect([value.statusCode, value.json()]).toMatchObject([200, { status: "saved" }]);
    const { revision } = value.json<{ revision: string }>();
    const change = await post("fields/change", { ...login, revision, change: ADD_COST });
    expect([change.statusCode, change.json()]).toMatchObject([200, { status: "saved" }]);
    const text = await read("jobs/Tasks/login/page.md");
    expect(text).toContain("effort: 3");
    expect(text).toContain("cost:");

    const tasks = { path: "Work/Tasks", seen, revision: revisionOf(TASKS) };
    const view = await post("collection/change", { ...tasks, change: ADD_BOARD });
    expect([view.statusCode, view.json()]).toMatchObject([200, { status: "saved" }]);
    expect(await read("jobs/Tasks/page.md")).toContain("name: Board");
    await oldPathsAreUntouched();
  });

  test("a save after the page's own title moved it asks for the text it started from, then lands", async () => {
    const seen = await reading();
    const now = await retitle("Work/Tasks/login", "Sign in");
    await write("Work/Tasks/login/page.md", OTHER);
    // Renaming the page changed the file, so the original revision is out of date.
    const start = { path: "Work/Tasks/login", seen, revision: revisionOf(LOGIN) };
    const value = { ...start, name: "effort", value: 3 };
    const asked = await post("fields/value", value);
    expect([asked.statusCode, asked.json()]).toMatchObject([409, { status: "send-start-text" }]);
    const saved = await post("fields/value", { ...value, startText: LOGIN });
    expect([saved.statusCode, saved.json()]).toMatchObject([200, { status: "saved" }]);
    const text = await read(`${now}/page.md`);
    expect(text).toContain("title: Sign in");
    expect(text).toContain("effort: 3");
    expect(await read("Work/Tasks/login/page.md")).toBe(OTHER);
  });

  test("reads fields after a move and saves with the returned revision and original move count", async () => {
    const seen = await moveAbove();
    const fields = await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/items/fields`,
      query: { path: "Work/Tasks/login", seen },
    });
    expect(fields.json()).toMatchObject({ revision: revisionOf(LOGIN) });
    expect(fields.headers[MOVE_COUNT_HEADER]).toBe(await reading());
    // Use the revision from the fields response but keep the original move count with the original
    // path.
    const saved = await post("fields/value", {
      path: "Work/Tasks/login",
      seen,
      revision: fields.json<{ revision: string }>().revision,
      name: "effort",
      value: 5,
    });
    expect(saved.statusCode).toBe(200);
    expect(await read("jobs/Tasks/login/page.md")).toContain("effort: 5");
  });

  test("a new choice is added to the Collection where it is now", async () => {
    const seen = await moveAbove();
    const saved = await post("fields/value", {
      path: "Work/Tasks/login",
      seen,
      revision: revisionOf(LOGIN),
      name: "status",
      value: "Blocked",
    });
    expect(saved.json()).toMatchObject({ status: "saved", added: ["Blocked"] });
    expect(await read("jobs/Tasks/page.md")).toContain("Blocked");
    await oldPathsAreUntouched();
  });

  test("a renamed view is renamed in the blocks of the Collection where it is now", async () => {
    const block = (path: string) =>
      `# Home\n\n<!-- nido:collection views="All" -->\n[Tasks](${path}/page.md)\n`;
    const seen = await moveAbove();
    await write("home.md", block("jobs/Tasks"));
    await write("old.md", block("Work/Tasks"));
    const renamed = await post("collection/change", {
      path: "Work/Tasks",
      seen,
      revision: revisionOf(TASKS),
      change: { kind: "rename-view", name: "All", to: "Everything" },
    });
    expect(renamed.json()).toMatchObject({ status: "saved", blocks: { updated: ["home.md"] } });
    expect(await read("home.md")).toContain("Everything");
    expect(await read("old.md")).toBe(block("Work/Tasks"));
  });

  test("a Collection page with no nido block gets its ID where it is now", async () => {
    const plain = "---\ntitle: Ideas\n---\n";
    await write("Work/Ideas/page.md", plain);
    const seen = await reading();
    await retitle("Work", "Jobs");
    await write("Work/Ideas/page.md", OTHER);
    const saved = await post("collection/change", {
      path: "Work/Ideas",
      seen,
      revision: revisionOf(plain),
      change: ADD_BOARD,
    });
    expect(saved.json()).toMatchObject({ status: "saved" });
    expect(await read("jobs/Ideas/page.md")).toContain("schema: nido.page.v1");
    expect(await read("Work/Ideas/page.md")).toBe(OTHER);
  });

  test("without a reading, a save goes to the path as sent", async () => {
    await moveAbove();
    const saved = await post("fields/change", {
      path: "Work/Tasks/login",
      revision: revisionOf(LOGIN),
      startText: LOGIN,
      change: { kind: "remove", name: "effort" },
    });
    expect(saved.json()).not.toMatchObject({ status: "saved" });
    await oldPathsAreUntouched();
    expect(await read("jobs/Tasks/login/page.md")).toBe(LOGIN);
  });
});

test("saves sent while a move runs wait for it, then follow it", async () => {
  await app.close();
  const moves = new NestQueue();
  const counts = new PathLog({ queue: moves });
  const hub = createNestChangeHub();
  const idMaps = createKeptIdMaps(
    hub,
    createKeptCatalogs(hub, createPageHeadCache(), counts),
    counts,
  );
  app = Fastify();
  app.addHook("preClose", async () => hub.close());
  app.setErrorHandler((error, _request, reply) => {
    const { status, body } = errorReply(error);
    return reply.code(status).send(body);
  });
  const pageQueue = createPageQueue();
  await registerPageFieldRoutes(app, { homePath, pageQueue, moves, counts });
  await registerCollectionSettingsRoutes(app, { homePath, idMaps, pageQueue, moves, counts });

  let finish = () => {};
  const gate = new Promise<void>((done) => (finish = done));
  const seen = counts.label(nest.id);
  const moving = moves.run(nest.id, () =>
    counts.during(
      nest.id,
      async () => {
        await gate;
        await rename(join(nest.path, "Work"), join(nest.path, "Jobs"));
        await write("Work/Tasks/page.md", OTHER);
        await write("Work/Tasks/login/page.md", OTHER);
      },
      {
        after: () => idMaps.forget(nest.id),
        changes: () => [{ kind: "moved", from: "Work", to: "Jobs" }],
        failed: () => [],
      },
    ),
  );
  const login = { path: "Work/Tasks/login", seen, revision: revisionOf(LOGIN) };
  const saves = [
    post("fields/value", { ...login, startText: LOGIN, name: "effort", value: 3 }),
    post("fields/change", { ...login, startText: LOGIN, change: ADD_COST }),
    post("collection/change", {
      path: "Work/Tasks",
      seen,
      revision: revisionOf(TASKS),
      change: ADD_BOARD,
    }),
  ];
  // Give the save requests time to enter the queue before the move finishes.
  await Bun.sleep(50);
  finish();
  await moving;
  expect((await Promise.all(saves)).map((answer) => answer.statusCode)).toEqual([200, 200, 200]);
  const text = await read("Jobs/Tasks/login/page.md");
  expect(text).toContain("effort: 3");
  expect(text).toContain("cost:");
  expect(await read("Jobs/Tasks/page.md")).toContain("name: Board");
  await oldPathsAreUntouched();
});
