import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createPageHeadCache, updateSettings, type CollectionChangeOutcome } from "@nido/core";
import type { MovePreview } from "@nido/core/move-review";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import Fastify, { type FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { registerCollectionSettingsRoutes } from "./collection-settings-routes.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { NestQueue } from "./nest-queue.js";
import { registerPageFieldRoutes } from "./page-field-routes.js";
import { createPageQueue, type PageQueue } from "./page-queue.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";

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
  "          - {name: Done, group: done}",
  "      due: {type: date}",
  "    views:",
  "      - name: Board",
  "        layout: board",
  "        group: status",
  "      - name: All",
  "        layout: table",
  "---",
  "# Tasks",
  "",
].join("\n");

const FIX_LOGIN = "---\ntitle: Fix login\nstatus: Not started # soon\n---\nText.\n";
const DOTTED = "---\ntitle: Dotted\nstatus: Done\n---\n";

const FILES: Record<string, string> = {
  "Tasks/page.md": TASKS,
  "Tasks/fix-login.md": FIX_LOGIN,
  "Tasks/write-docs.md": "---\ntitle: Write docs\nstatus: Done\n---\n",
  // Hidden by the Web app's default settings.
  "Tasks/.dotted.md": DOTTED,
  "Plain/notes.md": "# Not a Collection's page folder\n",
  // Page folders that aren't Collections yet: one with a title only, one with no frontmatter.
  "Ideas/page.md": "---\ntitle: Ideas # for later\n---\n# Ideas\n",
  "Ideas/tea.md": "---\ntitle: Tea\n---\n",
  "Notes/page.md": "# Notes\n",
};

let dir = "";
let home = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-collection-settings-"));
  const built = await buildSampleHome(dir, { variant: "demo" });
  home = built.homePath;
  const [first] = built.nests;
  if (!first) throw new Error("The sample Home has no Nest.");
  nest = first;
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(nest.path, path)), { recursive: true });
    await writeFile(join(nest.path, path), text);
  }
  app = await createSignedInApp({ homePath: home });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex");
const read = (path: string) => readFile(join(nest.path, path), "utf8");
const errorCode = (response: { json<T>(): T }) =>
  response.json<{ error: { code: string } }>().error.code;

function change(body: object, nestId = nest.id) {
  return app.inject({
    method: "POST",
    url: `/v1/nests/${nestId}/items/collection/change`,
    payload: body,
  });
}

/** The ID Nido gives the item at `path` when it's opened. */
async function identify(path: string) {
  const response = await app.inject({
    method: "POST",
    url: `/v1/nests/${nest.id}/items/identify`,
    payload: { path },
  });
  expect(response.statusCode).toBe(200);
  return response.json<{ id: string }>();
}

/** Moves `from` to `to` with Nido's move, which takes an ID kept in Nido's records along. */
async function moveInNido(from: string, to: string) {
  const url = `/v1/nests/${nest.id}/moves`;
  const started = await app.inject({ method: "POST", url, payload: { from, to } });
  const { id } = started.json<{ id: string }>();
  const state = async () =>
    (await app.inject({ method: "GET", url: `${url}/${id}` })).json<MovePreview>().state;
  while ((await state()) === "planning") await Bun.sleep(10);
  await app.inject({ method: "POST", url: `${url}/${id}/run`, payload: { confirmed: true } });
  while ((await state()) === "running") await Bun.sleep(10);
  expect(await state()).toBe("complete");
}

/** Sends `body`, a change, to Tasks as it reads now. */
async function changeTasks(body: object) {
  const response = await change({
    path: "Tasks",
    revision: revisionOf(await read("Tasks/page.md")),
    change: body,
  });
  return {
    status: response.statusCode,
    outcome: response.json<CollectionChangeOutcome>(),
    label: response.headers[MOVE_COUNT_HEADER],
  };
}

/** Replaces the app with the field and Collection routes alone, sharing `pageQueue`. */
async function routesSharing(pageQueue: PageQueue, moves?: NestQueue) {
  await app.close();
  app = Fastify();
  const headCache = createPageHeadCache();
  const hub = createNestChangeHub();
  app.addHook("preClose", async () => hub.close());
  const counts = new PathLog();
  const idMaps = createKeptIdMaps(hub, createKeptCatalogs(hub, headCache, counts), counts);
  await registerPageFieldRoutes(app, { homePath: home, pageQueue });
  await registerCollectionSettingsRoutes(app, { homePath: home, idMaps, pageQueue, moves });
}

describe("POST /v1/nests/:nestId/items/collection/change", () => {
  test("saves a filter and a sort by the page's title", async () => {
    const settings = {
      filter: { match: "all", parts: [{ field: "title", op: "is-not", value: "Draft" }] },
      sort: [{ field: "title", order: "descending" }],
    };
    const saved = await changeTasks({ kind: "view", name: "All", settings });
    expect(saved.status).toBe(200);
    expect(saved.outcome).toMatchObject({ status: "saved", issues: [] });
    expect(await read("Tasks/page.md")).toContain("{field: title, order: descending}");
  });

  test("adds, renames, orders, sets and removes views, each in one write", async () => {
    const added = await changeTasks({ kind: "add-view", view: { name: "Board", layout: "list" } });
    expect(added.status).toBe(200);
    expect(added.outcome).toMatchObject({ status: "saved", view: "Board (2)", skipped: [] });
    const text = await read("Tasks/page.md");
    expect(added.outcome).toMatchObject({ text, revision: revisionOf(text) });
    expect(text).toBe(
      TASKS.replace("---\n# Tasks", "      - name: Board (2)\n        layout: list\n---\n# Tasks"),
    );

    expect((await changeTasks({ kind: "rename-view", name: "Board (2)", to: "Soon" })).status).toBe(
      200,
    );
    expect(
      (await changeTasks({ kind: "order-views", names: ["Soon", "Board", "All"] })).status,
    ).toBe(200);
    const set = await changeTasks({
      kind: "view",
      name: "Soon",
      settings: {
        filter: {
          match: "all",
          parts: [
            { field: "due", op: "is", value: "this-week" },
            { match: "any", parts: [{ field: "status", op: "not-in-group", value: "done" }] },
          ],
        },
        sort: [{ field: "due", order: "ascending" }],
        show: ["status"],
      },
    });
    expect(set.status).toBe(200);
    expect(await read("Tasks/page.md")).toContain(
      [
        "      - name: Soon",
        "        layout: list",
        "        filter: {all: [{field: due, is: this-week}, {any: [{field: status, not-in-group: done}]}]}",
        "        sort: [{field: due, order: ascending}]",
        "        show: [status]",
        "      - name: Board",
      ].join("\n"),
    );
    expect((await changeTasks({ kind: "remove-view", name: "Soon" })).status).toBe(200);
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test("turns a view's checkbox on, and takes it out when it's off", async () => {
    const view = (checkbox: boolean) =>
      changeTasks({ kind: "view", name: "All", settings: { checkbox } });
    expect((await view(true)).status).toBe(200);
    expect(await read("Tasks/page.md")).toContain("checkbox: true");
    expect((await view(false)).status).toBe(200);
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test("hides a board's columns, the one for no value included, and shows them again", async () => {
    const hide = (hiddenGroups: (string | null)[]) =>
      changeTasks({ kind: "view", name: "Board", settings: { hiddenGroups } });
    const hidden = await hide(["Done", null]);
    expect(hidden.status).toBe(200);
    expect(hidden.outcome).toMatchObject({ status: "saved", issues: [] });
    expect(await read("Tasks/page.md")).not.toBe(TASKS);
    expect((await hide([])).status).toBe(200);
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test("turns a gallery's pictures off, and takes the setting out when they're on", async () => {
    const set = (settings: object) => changeTasks({ kind: "view", name: "All", settings });
    expect((await set({ layout: "gallery", picture: false })).status).toBe(200);
    expect(await read("Tasks/page.md")).toContain("layout: gallery\n        picture: false\n");
    expect((await set({ layout: "table", picture: true })).status).toBe(200);
    expect(await read("Tasks/page.md")).toBe(TASKS);
    expect((await set({ picture: "cover" })).status).toBe(400);
  });

  test("sets a calendar's date and a timeline's dates, and takes them out", async () => {
    const set = (settings: object) => changeTasks({ kind: "view", name: "All", settings });
    await changeTasks({ kind: "field", change: { kind: "add", name: "start", type: "date" } });
    const before = await read("Tasks/page.md");
    const dated = await set({ date: "due", dates: ["start", "due"] });
    expect(dated.status).toBe(200);
    expect(dated.outcome).toMatchObject({ status: "saved", issues: [] });
    expect(await read("Tasks/page.md")).toContain("date: due\n        dates: [start, due]\n");
    expect((await set({ date: null, dates: [] })).status).toBe(200);
    expect(await read("Tasks/page.md")).toBe(before);

    const added = await changeTasks({
      kind: "add-view",
      view: { name: "Month", layout: "calendar", date: "start" },
    });
    expect(added.outcome).toMatchObject({ status: "saved", view: "Month" });
    const text = await read("Tasks/page.md");
    expect(await set({ dates: ["due"] })).toMatchObject({
      status: 422,
      outcome: { status: "refused", reason: "bad-view" },
    });
    expect((await set({ date: 5 })).status).toBe(400);
    expect((await set({ dates: null })).status).toBe(400);
    expect(await read("Tasks/page.md")).toBe(text);
  });

  test("takes a filter eight groups deep, and clears a filter and a group with null", async () => {
    let deep: object = { field: "due", op: "is", value: "today" };
    for (let depth = 0; depth < 8; depth += 1) deep = { match: "all", parts: [deep] };
    const set = (settings: object) => changeTasks({ kind: "view", name: "All", settings });
    expect((await set({ filter: deep, group: "status" })).status).toBe(200);
    expect(await read("Tasks/page.md")).not.toBe(TASKS);
    expect((await set({ filter: null, group: null })).status).toBe(200);
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test("renames a choice in the Collection and in each item that has it", async () => {
    const renamed = await changeTasks({
      kind: "field",
      change: { kind: "rename-choice", name: "status", choice: "Done", to: "Finished" },
    });
    expect(renamed.status).toBe(200);
    expect(renamed.outcome).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/page.md")).toContain("{name: Finished, group: done}");
    expect(await read("Tasks/write-docs.md")).toContain("status: Finished");
    expect(await read("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });

  test("asks before deleting a choice items have, then takes it out of them", async () => {
    const remove = {
      kind: "field",
      change: { kind: "remove-choice", name: "status", choice: "Done" },
    };
    const asked = await changeTasks(remove);
    expect(asked.status).toBe(409);
    expect(asked.outcome).toEqual({ status: "items-have-choice", paths: ["Tasks/write-docs.md"] });
    expect(await read("Tasks/page.md")).toBe(TASKS);
    const response = await change({
      path: "Tasks",
      revision: revisionOf(TASKS),
      change: remove,
      removeFromItems: true,
    });
    expect(response.statusCode).toBe(200);
    expect(await read("Tasks/page.md")).not.toContain("Done");
    expect(await read("Tasks/write-docs.md")).not.toContain("status");
    const gone = await changeTasks(remove);
    expect(gone.outcome).toMatchObject({ status: "saved" });
  });

  test("renames a field in the Collection and in each item the Web app shows", async () => {
    const renamed = await changeTasks({
      kind: "field",
      change: { kind: "rename", name: "status", to: "state" },
    });
    expect(renamed.status).toBe(200);
    expect(renamed.outcome).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/page.md")).toContain("        group: state");
    expect(await read("Tasks/fix-login.md")).toBe(FIX_LOGIN.replace("status:", "state:"));
    expect(await read("Tasks/write-docs.md")).toContain("state: Done");
    // The default settings hide dotfiles, so the rename should leave this file untouched.
    expect(await read("Tasks/.dotted.md")).toBe(DOTTED);
  });

  test("rewrites the items the Web app's hidden-file settings show", async () => {
    await updateSettings(home, { client: "web", set: { "files.hideDotfiles": false } });
    const renamed = await changeTasks({
      kind: "field",
      change: { kind: "rename", name: "status", to: "state" },
    });
    expect(renamed.status).toBe(200);
    expect(await read("Tasks/.dotted.md")).toContain("state: Done");
  });

  test("asks before rewriting a read-only item, then rewrites it and keeps it read-only", async () => {
    await chmod(join(nest.path, "Tasks/write-docs.md"), 0o444);
    const rename = { kind: "field", change: { kind: "remove", name: "status" } };
    const asked = await changeTasks(rename);
    expect(asked.status).toBe(409);
    expect(asked.outcome).toEqual({ status: "items-read-only", paths: ["Tasks/write-docs.md"] });
    expect(await read("Tasks/page.md")).toBe(TASKS);

    const response = await change({
      path: "Tasks",
      revision: revisionOf(TASKS),
      change: rename,
      saveAnyway: true,
    });
    expect(response.statusCode).toBe(200);
    expect(await read("Tasks/write-docs.md")).not.toContain("status");
    expect((await stat(join(nest.path, "Tasks/write-docs.md"))).mode & 0o222).toBe(0);
  });

  test("asks for the text it was read as when the page changed, then saves", async () => {
    const changed = TASKS.replace("# Tasks", "# Tasks, changed elsewhere");
    await writeFile(join(nest.path, "Tasks/page.md"), changed);
    const request = {
      path: "Tasks",
      revision: revisionOf(TASKS),
      change: { kind: "remove-view", name: "All" },
    };
    const asked = await change(request);
    expect(asked.statusCode).toBe(409);
    expect(asked.json<CollectionChangeOutcome>()).toEqual({ status: "send-start-text" });

    const saved = await change({ ...request, startText: TASKS, startBom: false });
    expect(saved.statusCode).toBe(200);
    expect(await read("Tasks/page.md")).toBe(
      changed.replace("      - name: All\n        layout: table\n", ""),
    );
  });

  test("makes a page folder with no nido block a Collection, giving the page its ID first", async () => {
    const before = await read("Ideas/page.md");
    const added = await change({
      path: "Ideas",
      revision: revisionOf(before),
      change: { kind: "add-view", view: { name: "All", layout: "table" } },
    });
    expect(added.statusCode).toBe(200);
    const text = await read("Ideas/page.md");
    expect(added.json<CollectionChangeOutcome>()).toMatchObject({
      status: "saved",
      text,
      revision: revisionOf(text),
    });
    expect(text).toMatch(
      /^---\ntitle: Ideas # for later\nnido:\n {2}schema: nido\.page\.v1\n {2}id: [0-9a-f-]{36}\n {2}collection:\n/,
    );
    expect(text).toContain("      - name: All\n        layout: table\n");
    expect(text).toEndWith("---\n# Ideas\n");

    // The route also accepts an absolute path inside the Nest.
    const fielded = await change({
      path: join(nest.path, "Notes"),
      revision: revisionOf("# Notes\n"),
      change: { kind: "field", change: { kind: "add", name: "stage", type: "text" } },
    });
    expect(fielded.statusCode).toBe(200);
    const notes = await read("Notes/page.md");
    expect(notes).toMatch(/^---\nnido:\n {2}schema: nido\.page\.v1\n {2}id: [0-9a-f-]{36}\n/);
    expect(notes).toContain("stage: {type: text}");
    expect(notes).toEndWith("---\n# Notes\n");
  });

  test("makes a page read-only at first a Collection once it can be written, keeping its ID", async () => {
    const page = join(nest.path, "Notes/page.md");
    const makeCollection = () =>
      change({
        path: "Notes",
        revision: revisionOf(FILES["Notes/page.md"] ?? ""),
        change: { kind: "add-view", view: { name: "All", layout: "table" } },
      });
    await chmod(page, 0o444);
    const refused = await makeCollection();
    expect(refused.statusCode).toBe(422);
    expect(refused.json<CollectionChangeOutcome>()).toEqual({
      status: "refused",
      reason: "no-nido-block",
    });
    expect(await read("Notes/page.md")).toBe(FILES["Notes/page.md"] ?? "");
    const { id } = await identify("Notes");

    await chmod(page, 0o644);
    expect((await makeCollection()).statusCode).toBe(200);
    expect(await read("Notes/page.md")).toContain(`  id: ${id}\n`);
    expect(await identify("Notes")).toMatchObject({ id });
  });

  test("makes a page moved out of a repository a Collection, keeping its ID", async () => {
    await mkdir(join(nest.path, "Repo/.git"), { recursive: true });
    await mkdir(join(nest.path, "Repo/Plans"));
    await writeFile(join(nest.path, "Repo/Plans/page.md"), "# Plans\n");
    const makeCollection = (path: string) =>
      change({
        path,
        revision: revisionOf("# Plans\n"),
        change: { kind: "add-view", view: { name: "All", layout: "table" } },
      });
    const { id } = await identify("Repo/Plans");
    expect((await makeCollection("Repo/Plans")).statusCode).toBe(422);
    expect(await read("Repo/Plans/page.md")).toBe("# Plans\n");

    await moveInNido("Repo/Plans", "Plans");
    expect((await makeCollection("Plans")).statusCode).toBe(200);
    expect(await read("Plans/page.md")).toContain(`  id: ${id}\n`);
  });

  test("asks for the text it was read as when a page with no nido block changed since", async () => {
    await writeFile(join(nest.path, "Notes/page.md"), "# Notes\n\nMore.\n");
    const request = {
      path: "Notes",
      revision: revisionOf("# Notes\n"),
      change: { kind: "add-view", view: { name: "All", layout: "list" } },
    };
    const asked = await change(request);
    expect(asked.statusCode).toBe(409);
    expect(asked.json<CollectionChangeOutcome>()).toEqual({ status: "send-start-text" });
    expect(await read("Notes/page.md")).toBe("# Notes\n\nMore.\n");

    const saved = await change({ ...request, startText: "# Notes\n" });
    expect(saved.statusCode).toBe(200);
    const text = await read("Notes/page.md");
    expect(text).toContain("        layout: list\n");
    expect(text).toEndWith("---\n# Notes\n\nMore.\n");
  });

  test("keeps the byte order mark of a page with no nido block", async () => {
    await writeFile(join(nest.path, "Notes/page.md"), "\uFEFF# Notes\n");
    const saved = await change({
      path: "Notes",
      revision: revisionOf("\uFEFF# Notes\n"),
      change: { kind: "add-view", view: { name: "All", layout: "list" } },
    });
    expect(saved.statusCode).toBe(200);
    const text = await read("Notes/page.md");
    expect(text).toStartWith("\uFEFF---\n");
    expect(text).toEndWith("---\n# Notes\n");
  });

  test("refuses what Core refuses with its reason, writing nothing", async () => {
    for (const [path, body, refused] of [
      ["Tasks", { kind: "remove-view", name: "Nowhere" }, { reason: "no-such-view" }],
      ["Tasks", { kind: "rename-view", name: "All", to: "Board" }, { reason: "name-taken" }],
      ["Tasks", { kind: "order-views", names: ["All"] }, { reason: "view-order" }],
      ["Tasks/page.md", { kind: "remove-view", name: "All" }, { reason: "not-a-page-folder" }],
      [
        "Tasks",
        { kind: "view", name: "All", settings: { group: "nowhere" } },
        { reason: "bad-view" },
      ],
    ] satisfies [string, object, object][]) {
      const revision = revisionOf(TASKS);
      const response = await change({ path, revision, change: body });
      expect(response.statusCode, JSON.stringify(body)).toBe(422);
      expect(response.json<CollectionChangeOutcome>(), JSON.stringify(body)).toMatchObject({
        status: "refused",
        ...refused,
      });
    }
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test("answers 400 for a change it can't read, and writes nothing", async () => {
    // Nine nested groups exceed the eight-level limit.
    let deep: object = { field: "due", op: "is", value: "today" };
    for (let depth = 0; depth < 9; depth += 1) deep = { match: "all", parts: [deep] };
    for (const body of [
      { kind: "paint-view", name: "All" },
      { kind: "remove-view", name: "All", extra: true },
      { kind: "add-view", view: { name: "New", layout: "grid" } },
      { kind: "add-view", view: { name: "New", layout: "list", colour: "red" } },
      { kind: "view", name: "All", settings: { sort: [{ field: "due", order: "up" }] } },
      { kind: "view", name: "All", settings: { filter: { match: "all", parts: [{}] } } },
      { kind: "view", name: "All", settings: { filter: deep } },
      { kind: "order-views", names: "All" },
      { kind: "field", change: { kind: "rename", name: "status" } },
    ]) {
      const response = await change({ path: "Tasks", revision: revisionOf(TASKS), change: body });
      expect(response.statusCode, JSON.stringify(body)).toBe(400);
      expect(errorCode(response), JSON.stringify(body)).toBe("invalid-request");
    }
    const missing = await change({ path: "Tasks", change: { kind: "remove-view", name: "All" } });
    expect(missing.statusCode).toBe(400);
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "saves while another file in the Nest can't be opened",
    async () => {
      const locked = join(nest.path, "Plain/locked.md");
      await writeFile(locked, "# Locked\n");
      await chmod(locked, 0o000);
      try {
        expect((await changeTasks({ kind: "remove-view", name: "All" })).status).toBe(200);
      } finally {
        await chmod(locked, 0o644);
      }
    },
  );

  test("answers 404 for nothing there, and never writes inside .nido", async () => {
    const nowhere = await change({
      path: "Nowhere",
      revision: revisionOf(TASKS),
      change: { kind: "remove-view", name: "All" },
    });
    expect(nowhere.statusCode).toBe(404);
    expect(errorCode(nowhere)).toBe("not-found");

    await mkdir(join(nest.path, ".nido/Kept"), { recursive: true });
    await writeFile(join(nest.path, ".nido/Kept/page.md"), TASKS);
    const kept = await change({
      path: ".nido/Kept",
      revision: revisionOf(TASKS),
      change: { kind: "remove-view", name: "All" },
    });
    expect(kept.statusCode).toBe(403);
    expect(errorCode(kept)).toBe("protected");
    expect(await read(".nido/Kept/page.md")).toBe(TASKS);
  });

  test("rewrites each item in the queue a value save to that item waits in", async () => {
    // Record the queue keys used by both routes so we can compare their order.
    const queue = createPageQueue();
    const keys: string[] = [];
    await routesSharing({
      queued(key, work) {
        keys.push(key);
        return queue.queued(key, work);
      },
    });

    const items = ["Tasks/fix-login.md", "Tasks/write-docs.md"];
    for (const path of items) {
      const saved = await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/items/fields/value`,
        payload: { path, revision: revisionOf(await read(path)), name: "note", value: "kept" },
      });
      expect(saved.statusCode).toBe(200);
    }
    const valueKeys = keys.splice(0);
    const renamed = await changeTasks({
      kind: "field",
      change: { kind: "rename", name: "status", to: "state" },
    });
    expect(renamed.status).toBe(200);
    // Both routes must queue the Collection before the item. Reversing
    // that order in either route could make the two writes wait forever.
    const [collectionKey, ...itemKeys] = keys;
    expect(valueKeys).toEqual(itemKeys.flatMap((key) => [collectionKey ?? "none", key]));
    for (const path of items) expect(await read(path)).toContain("note: kept");
  });

  test("waits for a move in the Nest, so none of its pages can move while they're written", async () => {
    const moves = new NestQueue();
    const queue = createPageQueue();
    const started: string[] = [];
    await routesSharing(
      {
        queued(key, work) {
          started.push(key);
          return queue.queued(key, work);
        },
      },
      moves,
    );
    let finish = () => {};
    const moving = moves.run(nest.id, () => new Promise<void>((resolve) => (finish = resolve)));
    const changing = changeTasks({ kind: "rename-view", name: "All", to: "Everything" });
    // Reads can finish during the move, but the Collection change must wait.
    const url = `/v1/nests/${nest.id}/items/fields`;
    await app.inject({ method: "GET", url, query: { path: "Tasks" } });
    await app.inject({ method: "GET", url, query: { path: "Tasks" } });
    expect(started).toEqual([]);
    finish();
    await moving;
    expect((await changing).status).toBe(200);
    expect(await read("Tasks/page.md")).toContain("name: Everything");
  });

  test("waits for a change to the Collection's page's own fields sent at once", async () => {
    for (let round = 0; round < 5; round += 1) {
      await writeFile(join(nest.path, "Tasks/page.md"), TASKS);
      const revision = revisionOf(TASKS);
      const answers = await Promise.all([
        change({ path: "Tasks", revision, change: { kind: "remove-view", name: "All" } }),
        app.inject({
          method: "POST",
          url: `/v1/nests/${nest.id}/items/fields/value`,
          payload: { path: "Tasks/page.md", revision, name: "owner", value: "Ops" },
        }),
      ]);
      const outcomes = answers.map((answer) => answer.json<{ status: string }>().status);
      expect(outcomes.toSorted(), `round ${round}`).toEqual(["saved", "send-start-text"]);
    }
  });
  test("updates the blocks that list a renamed or removed view, and answers which", async () => {
    const own = '\n<!-- nido:collection views="Board" -->\n[Tasks](page.md)\n';
    await writeFile(join(nest.path, "Tasks/page.md"), TASKS + own);
    const home = '# Home\n\n<!-- nido:collection views="Board, All" -->\n[Tasks](Tasks/page.md)\n';
    await writeFile(join(nest.path, "home.md"), home);

    const reading = async () =>
      (await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/items?path=.` })).headers[
        MOVE_COUNT_HEADER
      ];
    const renamed = await changeTasks({ kind: "rename-view", name: "Board", to: "Cards" });
    expect(renamed.status).toBe(200);
    expect(renamed.label).toBe(await reading());
    expect(renamed.outcome).toMatchObject({
      status: "saved",
      blocks: { updated: ["home.md"], skipped: [], checked: true },
    });
    // The Collection's own page's block changes in the same write as its view.
    const text = await read("Tasks/page.md");
    expect(text).toContain('<!-- nido:collection views="Cards" -->\n[Tasks](page.md)');
    expect(renamed.outcome).toMatchObject({ text, revision: revisionOf(text) });
    expect(await read("home.md")).toBe(home.replace('views="Board, All"', 'views="Cards, All"'));

    await writeFile(join(nest.path, "elsewhere.md"), "# Elsewhere\n");
    await moveInNido("elsewhere.md", "moved.md");
    const removed = await changeTasks({ kind: "remove-view", name: "All" });
    expect(removed.outcome).toMatchObject({ blocks: { updated: ["home.md"] } });
    expect(removed.label).toBe(await reading());
    expect(removed.label).not.toBe(renamed.label);
    expect(await read("home.md")).toBe(home.replace('views="Board, All"', 'views="Cards"'));

    // Any other change looks at no block.
    const added = await changeTasks({ kind: "add-view", view: { name: "Soon", layout: "list" } });
    expect(added.outcome).toMatchObject({ status: "saved", blocks: null });
  });

  test("updates a read-only page's block with saveAnyway, for a path with a slash at its end", async () => {
    const text = '# Home\n\n<!-- nido:collection views="Board" -->\n[Tasks](Tasks/page.md)\n';
    await writeFile(join(nest.path, "home.md"), text);
    await chmod(join(nest.path, "home.md"), 0o444);
    const response = await change({
      path: "Tasks/",
      revision: revisionOf(TASKS),
      change: { kind: "rename-view", name: "Board", to: "Cards" },
      saveAnyway: true,
    });
    expect(response.json<CollectionChangeOutcome>()).toMatchObject({
      blocks: { updated: ["home.md"], skipped: [] },
    });
  });

  test("updates the block of a page folder named like the Collection plus #blocks", async () => {
    const text = '# Notes\n\n<!-- nido:collection views="Board" -->\n[Tasks](../Tasks/page.md)\n';
    await mkdir(join(nest.path, "Tasks#blocks"));
    await writeFile(join(nest.path, "Tasks#blocks/page.md"), text);
    const renamed = await changeTasks({ kind: "rename-view", name: "Board", to: "Cards" });
    expect(renamed.outcome).toMatchObject({ blocks: { updated: ["Tasks#blocks/page.md"] } });
  });

  test("updates a parent page's block when a write to it waits for the Collection", async () => {
    await mkdir(join(nest.path, "Move/Tasks"), { recursive: true });
    await writeFile(join(nest.path, "Move/Tasks/page.md"), TASKS);
    const parent = '# Move\n\n<!-- nido:collection views="Board" -->\n[Tasks](Tasks/page.md)\n';
    await writeFile(join(nest.path, "Move/page.md"), parent);
    const at = (path: string) => `${nest.id}:${path}`;
    // Once the change holds the Collection's queue, a write to the parent comes in that waits
    // for the Collection too, as a value save to the Collection's page, an item of Move, does.
    const queue = createPageQueue();
    const order: string[] = [];
    let parentWrite: Promise<unknown> | null = null;
    await routesSharing({
      queued(key, work) {
        if (key !== at("Move/Tasks") || parentWrite !== null) return queue.queued(key, work);
        return queue.queued(key, () => {
          parentWrite = queue.queued(at("Move"), () =>
            queue.queued(at("Move/Tasks"), async () => order.push("parent's write")),
          );
          return work().finally(() => order.push("change"));
        });
      },
    });

    const response = await change({
      path: "Move/Tasks",
      revision: revisionOf(TASKS),
      change: { kind: "rename-view", name: "Board", to: "Cards" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<CollectionChangeOutcome>()).toMatchObject({
      blocks: { updated: ["Move/page.md"], skipped: [], checked: true },
    });
    await parentWrite;
    expect(order).toEqual(["change", "parent's write"]);
    expect(await read("Move/page.md")).toBe(parent.replace('views="Board"', 'views="Cards"'));
  });
});
