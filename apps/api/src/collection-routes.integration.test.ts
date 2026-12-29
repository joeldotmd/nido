import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { updateSettings } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import type { CollectionAnswer } from "./collection-answer.js";

const COLLECTION = `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      status:
        type: status
        choices:
          - {name: Not started, group: to-do}
          - {name: In progress, group: in-progress}
          - {name: Done, group: done}
      due: {type: date}
    views:
      - name: This week
        layout: list
        filter: {all: [{field: due, is: this-week}]}
        sort: [{field: due, order: ascending}]
        show: [status, due]
      - name: Board
        layout: board
        show: [due]
---
# Tasks
`;

const FILES: Record<string, string> = {
  "Tasks/page.md": COLLECTION,
  "Tasks/fix-login.md": "---\ntitle: Fix login\nstatus: In progress\ndue: 2027-01-13\n---\n",
  "Tasks/write-docs/page.md": "---\ntitle: Write docs\nstatus: Not started\ndue: 2027-01-20\n---\n",
  // A page with pages inside that isn't a Collection yet.
  "Trip/page.md": "---\ntitle: Trip\n---\n",
  "Trip/flights.md": "---\nbudget: 400\n---\n",
  // Items the hidden-file settings hide.
  "Tasks/.dotted.md": "---\ntitle: Dotted\nstatus: Done\n---\n",
  "Tasks/old.draft.md": "---\ntitle: Old draft\nstatus: Done\n---\n",
  // Launch starts in January but is due in February, so only the January timeline includes it.
  "Plans/page.md": `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      start: {type: date}
      due: {type: date}
    views:
      - {name: Month, layout: calendar, date: due}
      - {name: Time, layout: timeline, dates: [start, due]}
      - {name: All, layout: table}
      - {name: Gallery, layout: gallery}
      - {name: Plain, layout: gallery, picture: false}
---
`,
  "Plans/launch.md": "---\nstart: 2027-01-30\ndue: 2027-02-02\n---\n",
  "Plans/review.md": "---\ndue: 2027-01-14\n---\nText.\n\n![Sketch](sketch.png)\n",
  "Plans/someday.md": "---\n---\nOne *day*.\n\n![From the web](https://example.com/a.png)\n",
  "Plans/sketch.png": "png",
  // A folder that isn't a page.
  "Plain/a.md": "Text.\n",
};

let dir = "";
let home = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-collection-"));
  const sample = await buildSampleHome(dir, { variant: "demo" });
  home = sample.homePath;
  nest = sample.nests[0]!;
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

function collection(query: Record<string, string>, nestId = nest.id) {
  return app.inject({ method: "GET", url: `/v1/nests/${nestId}/items/collection`, query });
}

const titles = (items: { title: string }[]) => items.map((item) => item.title);
const errorCode = (response: { json<T>(): T }) =>
  response.json<{ error: { code: string } }>().error.code;

describe("GET /v1/nests/:nestId/items/collection", () => {
  test("answers a Collection's view, run on the day the reader gives", async () => {
    const response = await collection({ path: "Tasks", view: "Board", today: "2027-01-14" });
    expect(response.statusCode).toBe(200);
    const read = response.json<CollectionAnswer>();
    expect(read.views.map((view) => view.name)).toEqual(["This week", "Board"]);
    expect(read.view.name).toBe("Board");
    // A group lists its items' paths; each item comes once, in the run's items.
    expect(read.run.group?.groups.map((group) => [group.value, group.paths])).toEqual([
      [null, []],
      ["Not started", ["Tasks/write-docs"]],
      ["In progress", ["Tasks/fix-login.md"]],
      ["Done", ["Tasks/old.draft.md"]],
    ]);
    expect(read.run.items.find((item) => item.title === "Write docs")).toMatchObject({
      path: "Tasks/write-docs",
      representation: "page-container",
    });
  });

  test("sends each of the Collection's definitions once, not with every item", async () => {
    const response = await collection({ path: "Tasks", view: "Board", today: "2027-01-14" });
    const read = response.json<CollectionAnswer>();
    expect(read.collection?.fields.map((field) => [field.name, field.type])).toEqual([
      ["status", "status"],
      ["due", "date"],
    ]);
    expect(read.run.items.find((item) => item.title === "Fix login")?.fields).toEqual([
      { name: "status", value: { kind: "choice", choice: "In progress" } },
      { name: "due", value: { kind: "date", date: "2027-01-13" } },
    ]);
    // In the definition, in the item's value, and twice in its group: its value and its choice.
    expect(response.body.match(/Not started/gu)).toHaveLength(4);
  });

  test("sends a definition an item's own page has with the item", async () => {
    const page =
      "---\nnights: 3\nnido:\n  schema: nido.page.v1\n  fields:\n    nights: {type: number}\n---\n";
    await writeFile(join(nest.path, "Trip/hotels.md"), page);
    const read = (await collection({ path: "Trip", today: "2027-01-14" })).json<CollectionAnswer>();
    expect(read.run.items.map((item) => item.fields)).toEqual([
      [{ name: "budget", value: { kind: "written", written: 400 } }],
      [
        {
          name: "nights",
          definition: { name: "nights", type: "number", choices: [], show: null },
          value: { kind: "number", number: 3 },
        },
      ],
    ]);
  });

  test("runs the first view without one named, its dates relative to the reader's day", async () => {
    const thisWeek = async (today: string) =>
      titles((await collection({ path: "Tasks", today })).json<CollectionAnswer>().run.items);
    expect(await thisWeek("2027-01-14")).toEqual(["Fix login"]);
    expect(await thisWeek("2027-01-18")).toEqual(["Write docs"]);
  });

  test("answers a calendar's and a timeline's items between two days, those with no date apart", async () => {
    const plans = async (query: Record<string, string>) => {
      const response = await collection({ path: "Plans", today: "2027-01-14", ...query });
      expect(response.statusCode).toBe(200);
      return response.json<CollectionAnswer>().run;
    };
    const january = { first: "2027-01-01", last: "2027-01-31" };
    const review = { path: "Plans/review.md", first: "2027-01-14", last: "2027-01-14" };
    const month = await plans({ view: "Month", ...january });
    expect(month.dates).toEqual({
      fields: ["due"],
      placed: [review],
      undated: ["Plans/someday.md"],
    });
    expect(month.items.map((item) => item.path)).toEqual(["Plans/review.md", "Plans/someday.md"]);
    const launch = { path: "Plans/launch.md", first: "2027-01-30", last: "2027-02-02" };
    expect((await plans({ view: "Time", ...january })).dates).toEqual({
      fields: ["start", "due"],
      placed: [launch, review],
      undated: ["Plans/someday.md"],
    });
    // The calendar returns all three items without a date range. The table ignores the range.
    expect((await plans({ view: "Month" })).items).toHaveLength(3);
    const all = await plans({ view: "All", ...january });
    expect([all.items.length, all.dates]).toEqual([3, null]);
  });

  test("answers each item's picture or first words in a gallery, unless its pictures are off", async () => {
    const cards = async (view: string) => {
      const response = await collection({ path: "Plans", today: "2027-01-14", view });
      const { items } = response.json<CollectionAnswer>().run;
      return Object.fromEntries(items.map((item) => [item.name, item.card]));
    };
    expect(await cards("Gallery")).toEqual({
      "launch.md": { picture: null, text: null },
      "review.md": { picture: "Plans/sketch.png", text: null },
      "someday.md": { picture: null, text: "One day." },
    });
    for (const view of ["Plain", "All"]) {
      expect(Object.values(await cards(view))).toEqual([undefined, undefined, undefined]);
    }
  });

  test("answers 400 for one day without the other, or days it can't use", async () => {
    const unusable: Record<string, string>[] = [
      { first: "2027-01-01" },
      { last: "2027-01-31" },
      { first: "2027-01-31", last: "2027-01-01" },
      { first: "2027-02-30", last: "2027-03-01" },
      { first: "", last: "" },
    ];
    for (const days of unusable) {
      const response = await collection({ path: "Plans", today: "2027-01-14", ...days });
      expect(response.statusCode).toBe(400);
    }
  });

  test("runs a page with pages inside that isn't a Collection with one table view", async () => {
    const read = (await collection({ path: "Trip", today: "2027-01-14" })).json<CollectionAnswer>();
    expect(read.collection).toBeNull();
    expect(read.view).toMatchObject({ name: "All", layout: "table", show: ["budget"] });
    expect(titles(read.run.items)).toEqual(["flights.md"]);
  });

  test("answers a view with an item whose list holds itself", async () => {
    await writeFile(join(nest.path, "Trip/hotels.md"), "---\ntags: &t [booked, *t]\n---\n");
    const response = await collection({ path: "Trip", today: "2027-01-14" });
    expect(response.statusCode).toBe(200);
    const { items } = response.json<CollectionAnswer>().run;
    expect(titles(items)).toEqual(["flights.md", "hotels.md"]);
    expect(items[1]?.fields).toContainEqual({
      name: "tags",
      value: { kind: "written", written: ["booked", null] },
    });
  });

  test("answers with a small answer for a short page that repeats a long text", async () => {
    const lines = [
      `s: &s ${"x".repeat(30_000)}`,
      `l: &l [${Array(99).fill("*s").join(", ")}]`,
      `m: &m [${Array(101).fill("*l").join(", ")}]`,
      ...Array.from({ length: 10 }, (_, at) => `f${at}: *m`),
    ];
    await writeFile(join(nest.path, "Trip/bad.md"), `---\n${lines.join("\n")}\n---\n`);
    const response = await collection({ path: "Trip", today: "2027-01-14" });
    expect(response.statusCode).toBe(200);
    expect(response.body.length).toBeLessThan(5_000_000);
    const { items } = response.json<CollectionAnswer>().run;
    expect(titles(items)).toEqual(["bad.md", "flights.md"]);
    expect(items.map((item) => item.cut)).toEqual([true, false]);
    expect(items[1]?.fields).toContainEqual({
      name: "budget",
      value: { kind: "written", written: 400 },
    });
  });

  test("gives a copied page no ID, as only one of the two owns it", async () => {
    const page =
      "---\nnido:\n  schema: nido.page.v1\n  id: 0198c1f0-0000-7000-8000-000000000009\n---\n";
    await writeFile(join(nest.path, "Trip/hotels.md"), page);
    await writeFile(join(nest.path, "Trip/hotels copy.md"), page);
    const { run } = (
      await collection({ path: "Trip", today: "2027-01-14" })
    ).json<CollectionAnswer>();
    const ids = run.items.filter((item) => item.name.startsWith("hotels")).map((item) => item.id);
    expect(ids).toHaveLength(2);
    expect(ids).toContain("0198c1f0-0000-7000-8000-000000000009");
    expect(ids).toContain(null);
  });

  test("leaves out the items the Web app's hidden-file settings hide", async () => {
    const shown = async () =>
      titles(
        (
          await collection({ path: "Tasks", view: "Board", today: "2027-01-14" })
        ).json<CollectionAnswer>().run.items,
      );
    expect(await shown()).toEqual(["Fix login", "Old draft", "Write docs"]);
    await updateSettings(home, {
      client: "web",
      set: { "files.hideDotfiles": false, "files.hide": ["**/*.draft.md"] },
    });
    expect(await shown()).toEqual(["Dotted", "Fix login", "Write docs"]);
  });

  test("shows the hidden items too with showHidden, as the other lists do", async () => {
    const query = { path: "Tasks", view: "Board", today: "2027-01-14" };
    const response = await collection({ ...query, showHidden: "true" });
    expect(response.statusCode).toBe(200);
    expect(titles(response.json<CollectionAnswer>().run.items)).toEqual([
      "Dotted",
      "Fix login",
      "Old draft",
      "Write docs",
    ]);
    expect((await collection({ ...query, showHidden: "maybe" })).statusCode).toBe(400);
  });

  test("answers 404 for a view it doesn't have, nothing there, or another Nest", async () => {
    for (const [query, nestId, code] of [
      [{ path: "Tasks", view: "Calendar", today: "2027-01-14" }, nest.id, "unknown-view"],
      [{ path: "Nowhere", today: "2027-01-14" }, nest.id, "not-found"],
      [{ path: "Tasks", today: "2027-01-14" }, "another-nest", "nest-not-found"],
    ] satisfies [Record<string, string>, string, string][]) {
      const response = await collection(query, nestId);
      expect(response.statusCode, code).toBe(404);
      expect(errorCode(response), code).toBe(code);
    }
  });

  test("answers 400 for what isn't a page with pages inside, or a day it can't use", async () => {
    for (const [query, code] of [
      [{ path: "Plain", today: "2027-01-14" }, "not-a-page"],
      [{ path: "Tasks/fix-login.md", today: "2027-01-14" }, "not-a-page"],
      // A Collection's own page file: its folder gives the items.
      [{ path: "Tasks/page.md", today: "2027-01-14" }, "not-a-page"],
      [{ path: "Tasks", today: "2027-02-30" }, "invalid-option"],
      [{ path: "Tasks", today: "next week" }, "invalid-option"],
      // The server's clock can be in another time zone, so the reader's day is required.
      [{ path: "Tasks" }, "invalid-request"],
      [{ today: "2027-01-14" }, "invalid-request"],
      [{ path: "", today: "2027-01-14" }, "invalid-request"],
      [{ path: "Tasks", view: "", today: "2027-01-14" }, "invalid-request"],
    ] satisfies [Record<string, string>, string][]) {
      const response = await collection(query);
      expect(response.statusCode, JSON.stringify(query)).toBe(400);
      expect(errorCode(response), JSON.stringify(query)).toBe(code);
    }
  });
});
