import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createPageHeadCache,
  type FieldDefinition,
  type FieldValue,
  type PageDocument,
  type PageFieldChange,
  type PageFieldChangeOutcome,
  type PageFieldSaveOutcome,
  type PageFieldsAt,
} from "@nido/core";
import type { EnsuredItemId, PageEdit, PageSaveAnswer } from "@nido/core/content-contract";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import Fastify, { type FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { NestQueue } from "./nest-queue.js";
import type { PageFieldsAnswer } from "./page-field-answer.js";
import { registerPageFieldRoutes } from "./page-field-routes.js";
import * as queues from "./page-queue.js";
import { createPageQueue, type PageQueue } from "./page-queue.js";
import { registerPageSaveRoutes } from "./page-save-routes.js";
import { PathLog } from "./path-log.js";

const TRIP = [
  "---",
  "title: Trip to Lisbon",
  "budget: 1200 # euros",
  "booked: true",
  "nido:",
  "  schema: nido.page.v1",
  "  fields:",
  "    budget: {type: number}",
  "    booked: {type: checkbox}",
  "---",
  "# Trip",
  "",
].join("\n");

const TASKS = [
  "---",
  "nido:",
  "  schema: nido.page.v1",
  "  collection:",
  "    fields:",
  "      status:",
  "        type: status",
  "        choices:",
  "          - {name: Not started, group: to-do}",
  "          - {name: Done, group: done}",
  "---",
  "# Tasks",
  "",
].join("\n");

const FILES: Record<string, string> = {
  "Trip/page.md": TRIP,
  "Tasks/page.md": TASKS,
  "Tasks/fix-login.md": "---\ntitle: Fix login\nstatus: Not started\n---\nText.\n",
  "Plain/notes.txt": "Not a page.\n",
};

const ADD_DUE = { kind: "add", name: "due", type: "date" };

let dir = "";
let nest: SampleNest;
let app: FastifyInstance;
let homePath = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-page-fields-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(nest.path, path)), { recursive: true });
    await writeFile(join(nest.path, path), text);
  }
  app = await createSignedInApp({ homePath: home.homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex");
const read = (path: string) => readFile(join(nest.path, path), "utf8");
const errorCode = (response: { json<T>(): T }) =>
  response.json<{ error: { code: string } }>().error.code;

function fields(path: string, nestId = nest.id) {
  return app.inject({ method: "GET", url: `/v1/nests/${nestId}/items/fields`, query: { path } });
}

function post(route: "value" | "change", body: object, nestId = nest.id) {
  return app.inject({
    method: "POST",
    url: `/v1/nests/${nestId}/items/fields/${route}`,
    payload: body,
  });
}

describe("GET /v1/nests/:nestId/items/fields", () => {
  test("answers a page's own fields, with their types and the file's revision", async () => {
    const response = await fields("Trip");
    expect(response.statusCode).toBe(200);
    const read = response.json<PageFieldsAt>();
    expect(read.revision).toBe(revisionOf(TRIP));
    expect(read.fields.map((field) => [field.name, field.definition?.type, field.value])).toEqual([
      ["budget", "number", { kind: "number", number: 1200 }],
      ["booked", "checkbox", { kind: "checkbox", checked: true }],
    ]);
  });

  test("gives an item the types of the Collection its folder is", async () => {
    const read = (await fields("Tasks/fix-login.md")).json<PageFieldsAt>();
    expect(read.fields.map((field) => [field.name, field.definition?.type, field.value])).toEqual([
      ["status", "status", { kind: "choice", choice: "Not started" }],
    ]);
  });

  test("answers a list that holds itself, or that aliases repeat too often", async () => {
    const lines = ["a0: &a0 [x, x, x, x, x, x, x, x, x, x]"];
    for (let at = 1; at < 10; at++) {
      lines.push(
        `a${at}: &a${at} [${Array(10)
          .fill(`*a${at - 1}`)
          .join(", ")}]`,
      );
    }
    // One long text, a list that repeats it, and many fields that use the list.
    lines.push(`text: &text ${"x".repeat(10_000)}`);
    lines.push(`list: &list [${Array(1000).fill("*text").join(", ")}]`);
    for (let at = 0; at < 40; at++) lines.push(`f${at}: *list`);
    const page = `---\ntags: &t [home, *t]\nsizes: [1, .inf]\n${lines.join("\n")}\n---\nText.\n`;
    await writeFile(join(nest.path, "aliases.md"), page);
    const response = await fields("aliases.md");
    expect(response.statusCode).toBe(200);
    expect(response.body.length).toBeLessThan(1_300_000);
    const answer = response.json<PageFieldsAnswer>();
    expect(answer.cut).toBe(true);
    const [tags, sizes, first] = answer.fields;
    expect(tags).toEqual({
      name: "tags",
      definition: null,
      value: { kind: "written", written: ["home", null] },
    });
    expect(sizes?.value).toEqual({ kind: "written", written: [1, null] });
    expect(first?.value).toEqual({ kind: "written", written: Array(10).fill("x") });
    expect((await fields("Trip")).json<PageFieldsAnswer>().cut).toBe(false);
  });

  test("answers 400 for what isn't a page, 404 for nothing there or another Nest", async () => {
    for (const [path, nestId, status, code] of [
      ["Plain/notes.txt", nest.id, 400, "not-readable"],
      ["Plain", nest.id, 400, "not-readable"],
      ["Nowhere.md", nest.id, 404, "not-found"],
      ["Trip", "another-nest", 404, "nest-not-found"],
    ] satisfies [string, string, number, string][]) {
      const response = await fields(path, nestId);
      expect(response.statusCode, path).toBe(status);
      expect(errorCode(response), path).toBe(code);
    }
  });
});

describe("POST /v1/nests/:nestId/items/fields/value", () => {
  test("sets one field's value and answers the file's new revision", async () => {
    const response = await post("value", {
      path: "Trip",
      revision: revisionOf(TRIP),
      name: "budget",
      value: 1500,
    });
    expect(response.statusCode).toBe(200);
    const saved = response.json<PageFieldSaveOutcome>();
    const text = await read("Trip/page.md");
    expect(text).toBe(TRIP.replace("budget: 1200 # euros", "budget: 1500 # euros"));
    expect(saved).toEqual({ status: "saved", text, revision: revisionOf(text), added: [] });
  });

  test("clears a value, and keeps a text that reads as a checkbox as text", async () => {
    const cleared = await post("value", {
      path: "Trip",
      revision: revisionOf(TRIP),
      name: "budget",
      value: null,
    });
    expect(cleared.statusCode).toBe(200);
    const text = await read("Trip/page.md");
    expect(text).not.toContain("budget: 1200");
    // The body is read exactly as sent: "false" isn't turned into a checkbox's false.
    const refused = await post("value", {
      path: "Trip",
      revision: revisionOf(text),
      name: "booked",
      value: "false",
    });
    expect(refused.statusCode).toBe(422);
    expect(refused.json<PageFieldSaveOutcome>()).toEqual({
      status: "refused",
      reason: "doesnt-fit",
    });
  });

  test("asks for the text it was read as when the file changed, then saves", async () => {
    const changed = TRIP.replace("# Trip", "# Trip, changed elsewhere");
    await writeFile(join(nest.path, "Trip/page.md"), changed);
    const request = { path: "Trip", revision: revisionOf(TRIP), name: "budget", value: 900 };
    const asked = await post("value", request);
    expect(asked.statusCode).toBe(409);
    expect(asked.json<PageFieldSaveOutcome>()).toEqual({ status: "send-start-text", added: [] });

    const saved = await post("value", { ...request, startText: TRIP, startBom: false });
    expect(saved.statusCode).toBe(200);
    expect(await read("Trip/page.md")).toBe(
      changed.replace("budget: 1200 # euros", "budget: 900 # euros"),
    );
  });

  test("takes the text it was read as when that's over the API's usual 1 MiB", async () => {
    const long = TRIP + "Day one.\n".repeat(200_000);
    const changed = long.replace("# Trip", "# Trip, changed elsewhere");
    await writeFile(join(nest.path, "Trip/page.md"), changed);
    const response = await post("value", {
      path: "Trip",
      revision: revisionOf(long),
      startText: long,
      name: "budget",
      value: 900,
    });
    expect(response.statusCode).toBe(200);
    expect(await read("Trip/page.md")).toBe(
      changed.replace("budget: 1200 # euros", "budget: 900 # euros"),
    );
  });

  test("saves values sent at once for one page one after the other, losing none", async () => {
    // Without waiting for each other, both answered saved and one value was lost in most rounds.
    for (let round = 0; round < 5; round += 1) {
      await writeFile(join(nest.path, "Trip/page.md"), TRIP);
      const revision = revisionOf(TRIP);
      const answers = await Promise.all([
        post("value", { path: "Trip", revision, name: "budget", value: 1500 }),
        post("value", { path: "Trip/page.md", revision, name: "booked", value: false }),
      ]);
      const outcomes = answers.map((answer) => answer.json<PageFieldSaveOutcome>().status);
      expect(outcomes.toSorted(), `round ${round}`).toEqual(["saved", "send-start-text"]);
    }
  });

  test("saves a value and a change sent at once for one page one after the other", async () => {
    for (let round = 0; round < 5; round += 1) {
      await writeFile(join(nest.path, "Trip/page.md"), TRIP);
      const revision = revisionOf(TRIP);
      const answers = await Promise.all([
        post("value", { path: "Trip", revision, name: "budget", value: 1500 }),
        post("change", { path: "Trip", revision, change: { kind: "remove", name: "booked" } }),
      ]);
      const outcomes = answers.map((answer) => answer.json<{ status: string }>().status);
      expect(outcomes.toSorted(), `round ${round}`).toEqual(["saved", "send-start-text"]);
    }
  });

  /** Gives the page at `path` an ID, and answers it with an edit to its first block. */
  async function pageEdit(path: string) {
    const { id } = (
      await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/items/identify`,
        payload: { path },
      })
    ).json<EnsuredItemId>();
    const document = (
      await app.inject({
        method: "GET",
        url: `/v1/nests/${nest.id}/items/document`,
        query: { path },
      })
    ).json<PageDocument>();
    const edit: PageEdit = {
      parent: null,
      from: 0,
      to: 1,
      blocks: [
        {
          kind: "new",
          data: { type: "paragraph", inline: [{ type: "text", value: "Edited." }] },
          continues: "b0",
          children: [],
        },
      ],
    };
    return { id, revision: document.revision, edit };
  }

  test("saves one of a page save and a field save sent at once, losing neither", async () => {
    const path = "Tasks/fix-login.md";
    const { id, revision, edit } = await pageEdit(path);
    const [saved, value] = await Promise.all([
      app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/items/document/edits`,
        payload: { path, id, revision, edits: [edit] },
      }),
      post("value", { path, revision, name: "status", value: "Done" }),
    ]);
    const statuses = [
      saved.json<PageSaveAnswer>().status,
      value.json<PageFieldSaveOutcome>().status,
    ];
    expect(statuses.toSorted()).toEqual(["saved", "send-start-text"]);
    const text = await read(path);
    expect(text.endsWith("Edited.\n")).toBe(statuses[0] === "saved");
    expect(text.includes("status: Done")).toBe(statuses[1] === "saved");
  });

  test("runs a field save in the queues of its page and its Collection's page", async () => {
    const path = "Tasks/fix-login.md";
    const { id, revision, edit } = await pageEdit(path);
    const collection = await pageEdit("Tasks");
    // The two routes alone, sharing a queue that notes each key a write waits under.
    await app.close();
    app = Fastify();
    const headCache = createPageHeadCache();
    const hub = createNestChangeHub();
    app.addHook("preClose", async () => hub.close());
    const counts = new PathLog();
    const idMaps = createKeptIdMaps(hub, createKeptCatalogs(hub, headCache, counts), counts);
    const queue = createPageQueue();
    const keys: string[] = [];
    const pageQueue: PageQueue = {
      queued(key, work) {
        keys.push(key);
        return queue.queued(key, work);
      },
    };
    await registerPageSaveRoutes(app, { homePath, headCache, idMaps, pageQueue });
    await registerPageFieldRoutes(app, { homePath, pageQueue });

    const saved = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/document/edits`,
      payload: { path, id, revision, edits: [edit] },
    });
    expect(saved.statusCode).toBe(200);
    const saveKeys = keys.splice(0);
    const value = await post("value", {
      path,
      revision: revisionOf(await read(path)),
      name: "status",
      value: "Done",
    });
    expect(value.statusCode).toBe(200);
    const change = await post("change", {
      path,
      revision: revisionOf(await read(path)),
      change: ADD_DUE,
    });
    expect(change.statusCode).toBe(200);
    // A value save may add a choice to its Collection's field: it waits in the queue of the
    // Collection's page, then its own, as a Collection change does.
    const [folderKey, fieldKey, ...changeKeys] = keys.splice(0);
    expect(changeKeys).toEqual([fieldKey ?? "none"]);
    expect(saveKeys).toContain(fieldKey ?? "none");
    const collectionSaved = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/document/edits`,
      payload: {
        path: "Tasks",
        id: collection.id,
        revision: collection.revision,
        edits: [collection.edit],
      },
    });
    expect(collectionSaved.statusCode).toBe(200);
    expect(keys).toContain(folderKey ?? "none");
  });

  test("shares the app's one page queue with document saves", async () => {
    await app.close();
    const used: string[] = [];
    const create = createPageQueue;
    let made = 0;
    const creating = spyOn(queues, "createPageQueue").mockImplementation(() => {
      const queue = create();
      const number = (made += 1);
      return {
        queued(key, work) {
          used.push(`${number} ${key}`);
          return queue.queued(key, work);
        },
      };
    });
    try {
      app = await createSignedInApp({ homePath });
      const { id, revision, edit } = await pageEdit("Trip");
      const saved = await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/items/document/edits`,
        payload: { path: "Trip", id, revision, edits: [edit] },
      });
      expect(saved.statusCode).toBe(200);
      const bySave = used.splice(0);
      const started = { path: "Trip", revision: revisionOf(await read("Trip/page.md")) };
      expect((await post("change", { ...started, change: ADD_DUE })).statusCode).toBe(200);
      expect(used).toHaveLength(1);
      expect(bySave).toContain(used[0] ?? "none");
    } finally {
      creating.mockRestore();
    }
  });

  test("waits for a move in the Nest, so the page can't move while it's written", async () => {
    await app.close();
    app = Fastify();
    const moves = new NestQueue();
    const queue = createPageQueue();
    const started: string[] = [];
    const pageQueue: PageQueue = {
      queued(key, work) {
        started.push(key);
        return queue.queued(key, work);
      },
    };
    await registerPageFieldRoutes(app, { homePath, pageQueue, moves });
    let finish = () => {};
    const moving = moves.run(nest.id, () => new Promise<void>((resolve) => (finish = resolve)));
    const start = { path: "Trip", revision: revisionOf(TRIP), startText: TRIP };
    const value = post("value", { ...start, name: "budget", value: 900 });
    const change = post("change", { ...start, change: ADD_DUE });
    // A read sent after them is answered, and neither write has started.
    expect((await fields("Trip")).statusCode).toBe(200);
    expect(started).toEqual([]);
    finish();
    await moving;
    expect([(await value).statusCode, (await change).statusCode]).toEqual([200, 200]);
    expect(await read("Trip/page.md")).toContain("budget: 900");
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "saves while another file in the Nest can't be opened",
    async () => {
      const locked = join(nest.path, "Plain/locked.md");
      await writeFile(locked, "# Locked\n");
      await chmod(locked, 0o000);
      try {
        const response = await post("value", {
          path: "Trip",
          revision: revisionOf(TRIP),
          name: "budget",
          value: 1500,
        });
        expect(response.statusCode).toBe(200);
      } finally {
        await chmod(locked, 0o644);
      }
    },
  );

  test("adds a choice the Collection's field doesn't list to the Collection, then saves", async () => {
    const response = await post("value", {
      path: "Tasks/fix-login.md",
      revision: revisionOf(FILES["Tasks/fix-login.md"]!),
      name: "status",
      value: "Blocked",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<PageFieldSaveOutcome>()).toMatchObject({
      status: "saved",
      added: ["Blocked"],
    });
    expect(await read("Tasks/fix-login.md")).toContain("status: Blocked");
    expect(await read("Tasks/page.md")).toContain("Blocked");
  });

  test("saves each kind of value", async () => {
    const page = [
      "---",
      "nido:",
      "  schema: nido.page.v1",
      "  fields:",
      "    place: {type: text}",
      "    nights: {type: number}",
      "    booked: {type: checkbox}",
      "    start: {type: date}",
      "    tags: {type: multi-choice, choices: [{name: Sun}, {name: Sea}]}",
      "---",
      "",
    ].join("\n");
    await writeFile(join(nest.path, "kinds.md"), page);
    const kinds: [string, unknown, FieldValue][] = [
      ["place", "Lisbon", { kind: "text", text: "Lisbon" }],
      ["nights", 4, { kind: "number", number: 4 }],
      ["booked", false, { kind: "checkbox", checked: false }],
      ["start", { date: "2027-01-15" }, { kind: "date", date: "2027-01-15" }],
      ["tags", ["Sun", "Sea"], { kind: "choices", choices: ["Sun", "Sea"] }],
    ];
    for (const [name, value, shown] of kinds) {
      const { revision } = (await fields("kinds.md")).json<PageFieldsAnswer>();
      const response = await post("value", { path: "kinds.md", revision, name, value });
      expect(response.statusCode, name).toBe(200);
      const after = (await fields("kinds.md")).json<PageFieldsAnswer>();
      expect(after.fields.find((field) => field.name === name)?.value, name).toEqual(shown);
    }
  });

  test("asks before it writes a read-only file, then saves it with saveAnyway", async () => {
    const file = join(nest.path, "Trip/page.md");
    await chmod(file, 0o444);
    try {
      const request = { path: "Trip", revision: revisionOf(TRIP), name: "budget", value: 900 };
      const asked = await post("value", request);
      expect(asked.statusCode).toBe(409);
      expect(asked.json<PageFieldSaveOutcome>()).toEqual({
        status: "read-only",
        paths: ["Trip/page.md"],
      });
      const change = await post("change", {
        path: "Trip",
        revision: revisionOf(TRIP),
        change: ADD_DUE,
      });
      expect([change.statusCode, change.json<{ status: string }>().status]).toEqual([
        409,
        "read-only",
      ]);
      expect(await read("Trip/page.md")).toBe(TRIP);
      expect((await post("value", { ...request, saveAnyway: true })).statusCode).toBe(200);
      expect(await read("Trip/page.md")).toContain("budget: 900");
    } finally {
      await chmod(file, 0o644);
    }
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "answers 403 where it may not write",
    async () => {
      const folder = join(nest.path, "Trip");
      await chmod(folder, 0o555);
      try {
        const response = await post("value", {
          path: "Trip",
          revision: revisionOf(TRIP),
          name: "budget",
          value: 900,
        });
        expect(response.statusCode).toBe(403);
        expect(response.json<PageFieldSaveOutcome>()).toEqual({ status: "not-permitted" });
      } finally {
        await chmod(folder, 0o755);
      }
      expect(await read("Trip/page.md")).toBe(TRIP);
    },
  );

  test("keeps a file's byte order mark, which the text sent again has to say it had", async () => {
    const file = join(nest.path, "Trip/page.md");
    await writeFile(file, `\uFEFF${TRIP}`);
    const { revision } = (await fields("Trip")).json<PageFieldsAnswer>();
    const changed = TRIP.replace("# Trip", "# Trip, changed elsewhere");
    await writeFile(file, `\uFEFF${changed}`);
    const request = { path: "Trip", revision, startText: TRIP, name: "budget", value: 900 };
    const without = await post("value", request);
    expect(without.statusCode).toBe(409);
    expect(without.json<PageFieldSaveOutcome>()).toEqual({ status: "start-text-mismatch" });
    expect((await post("value", { ...request, startBom: true })).statusCode).toBe(200);
    expect(await read("Trip/page.md")).toBe(
      `\uFEFF${changed.replace("budget: 1200", "budget: 900")}`,
    );
  });

  test("answers 400 for a body it can't read, and writes nothing", async () => {
    const revision = revisionOf(TRIP);
    for (const body of [
      { path: "Trip", revision, value: 1 },
      { path: "Trip", revision, name: "budget" },
      { path: "Trip", revision, name: "budget", value: { amount: 1 } },
      { path: "Trip", revision, name: "budget", value: [1, 2] },
      { path: "Trip", revision, name: "budget", value: 1, extra: true },
    ]) {
      const response = await post("value", body);
      expect(response.statusCode, JSON.stringify(body)).toBe(400);
      expect(errorCode(response), JSON.stringify(body)).toBe("invalid-request");
    }
    expect(await read("Trip/page.md")).toBe(TRIP);
  });
});

describe("POST /v1/nests/:nestId/items/fields/change", () => {
  test("adds, renames and removes a page's own field, each in one write", async () => {
    const change = async (made: object) => {
      const text = await read("Trip/page.md");
      return post("change", { path: "Trip", revision: revisionOf(text), change: made });
    };
    const added = await change({
      kind: "add",
      name: "stage",
      type: "status",
      choices: [
        { name: "Idea", group: "to-do" },
        { name: "Booked", group: "done" },
      ],
    });
    expect(added.statusCode).toBe(200);
    expect(added.json<PageFieldChangeOutcome>()).toMatchObject({ status: "saved", issues: [] });

    expect((await change({ kind: "rename", name: "budget", to: "cost" })).statusCode).toBe(200);
    expect((await change({ kind: "remove", name: "booked" })).statusCode).toBe(200);
    const after = (await fields("Trip")).json<PageFieldsAt>();
    // A field the page defines shows with no value too.
    expect(after.fields.map((field) => [field.name, field.definition?.type])).toEqual([
      ["cost", "number"],
      ["stage", "status"],
    ]);
    const text = await read("Trip/page.md");
    expect(text).toContain("cost: 1200 # euros");
    expect(text).toContain("stage:");
  });

  test("changes a field's type, its choices and when it shows", async () => {
    const choices = [{ name: "Low" }, { name: "High", color: "red" }];
    const changes: [PageFieldChange, Partial<FieldDefinition>][] = [
      [{ kind: "type", name: "budget", type: "single-choice" }, { type: "single-choice" }],
      [
        { kind: "choices", name: "budget", choices },
        {
          choices: [
            { name: "Low", group: null, color: null },
            { name: "High", group: null, color: "red" },
          ],
        },
      ],
      [{ kind: "show", name: "budget", show: "always" }, { show: "always" }],
      [{ kind: "show", name: "budget", show: null }, { show: null }],
    ];
    for (const [change, definition] of changes) {
      const revision = revisionOf(await read("Trip/page.md"));
      const response = await post("change", { path: "Trip", revision, change });
      expect(response.statusCode, JSON.stringify(change)).toBe(200);
      const [budget] = (await fields("Trip")).json<PageFieldsAnswer>().fields;
      expect(budget?.definition, JSON.stringify(change)).toMatchObject(definition);
    }
  });

  test("renames and deletes a choice of a page's own field, its value included", async () => {
    const field = "    mood: {type: single-choice, choices: [{name: Calm}, {name: Busy}]}\n";
    const text = TRIP.replace("booked: true\n", "booked: true\nmood: Calm\n").replace(
      "    budget: {type: number}\n",
      `    budget: {type: number}\n${field}`,
    );
    await writeFile(join(nest.path, "Trip/page.md"), text);
    const send = async (change: object) =>
      post("change", {
        path: "Trip",
        revision: revisionOf(await read("Trip/page.md")),
        change: { name: "mood", ...change },
      });
    expect((await send({ kind: "rename-choice", choice: "Calm", to: "Quiet" })).statusCode).toBe(
      200,
    );
    expect(await read("Trip/page.md")).toContain("\nmood: Quiet\n");
    expect((await send({ kind: "remove-choice", choice: "Quiet" })).statusCode).toBe(200);
    expect(await read("Trip/page.md")).not.toContain("Quiet");
    const gone = await send({ kind: "remove-choice", choice: "Quiet" });
    expect(gone.statusCode).toBe(422);
    expect(gone.json<PageFieldChangeOutcome>()).toEqual({
      status: "refused",
      reason: "no-such-choice",
    });
  });

  test("refuses a name another field has, and a field the Collection defines", async () => {
    const trip = await post("change", {
      path: "Trip",
      revision: revisionOf(TRIP),
      change: { kind: "rename", name: "budget", to: "booked" },
    });
    expect(trip.statusCode).toBe(422);
    expect(trip.json<PageFieldChangeOutcome>()).toEqual({
      status: "refused",
      reason: "name-taken",
    });
    const item = await post("change", {
      path: "Tasks/fix-login.md",
      revision: revisionOf(FILES["Tasks/fix-login.md"]!),
      change: { kind: "remove", name: "status" },
    });
    expect(item.statusCode).toBe(422);
    expect(item.json<PageFieldChangeOutcome>()).toMatchObject({ status: "refused" });
    expect(await read("Trip/page.md")).toBe(TRIP);
  });

  test("answers 400 for a change it can't read, and writes nothing", async () => {
    const revision = revisionOf(TRIP);
    for (const change of [
      { kind: "add", name: "x", type: "spreadsheet" },
      { kind: "move", name: "budget" },
      { kind: "rename", name: "budget" },
      { kind: "show", name: "budget", show: "sometimes" },
      { kind: "choices", name: "budget", choices: [{ name: "a", group: "later" }] },
      { kind: "rename-choice", name: "budget", choice: "a" },
      { kind: "remove-choice", name: "budget" },
    ]) {
      const response = await post("change", { path: "Trip", revision, change });
      expect(response.statusCode, JSON.stringify(change)).toBe(400);
      expect(errorCode(response), JSON.stringify(change)).toBe("invalid-request");
    }
    expect(await read("Trip/page.md")).toBe(TRIP);
  });

  test("answers 404 for nothing there, and never writes inside .nido", async () => {
    const nowhere = await post("change", {
      path: "Nowhere.md",
      revision: revisionOf(""),
      change: { kind: "remove", name: "budget" },
    });
    expect(nowhere.statusCode).toBe(404);
    const inside = ".nido/kept.md";
    const text = "---\nbudget: 1\n---\n";
    await writeFile(join(nest.path, inside), text);
    const response = await post("value", {
      path: inside,
      revision: revisionOf(text),
      name: "budget",
      value: 2,
    });
    expect(response.statusCode).toBe(403);
    expect(errorCode(response)).toBe("protected");
    expect(await read(inside)).toBe(text);
  });
});
