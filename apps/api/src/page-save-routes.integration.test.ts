import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPageHeadCache,
  refreshNestCatalog,
  savePageFile,
  type PageDocument,
} from "@nido/core";
import type {
  EnsuredItemId,
  ItemDetails,
  PageEdit,
  PageRestoreAnswer,
  PageSaveAnswer,
} from "@nido/core/content-contract";
import type { MovePreview } from "@nido/core/move-review";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import {
  MAX_BLOCK_DEPTH,
  MAX_FORMATTING_DEPTH,
  PAGE_SAVE_BODY_LIMIT,
  registerPageSaveRoutes,
} from "./page-save-routes.js";
import { PathLog } from "./path-log.js";

const counts = new PathLog();

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-page-save-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const identify = async (path: string) =>
  (
    await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/identify`,
      payload: { path },
    })
  ).json<EnsuredItemId>();

const read = async (path: string) =>
  (
    await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/items/document`,
      query: { path },
    })
  ).json<PageDocument>();

const save = (payload: object, nestId = nest.id) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/items/document/edits`, payload });

/** Top-level block `index` becomes a paragraph saying `value`. */
const retype = (index: number, value: string): PageEdit => ({
  parent: null,
  from: index,
  to: index + 1,
  blocks: [
    {
      kind: "new",
      data: { type: "paragraph", inline: [{ type: "text", value }] },
      continues: `b${index}`,
      children: [],
    },
  ],
});

/** Block `index` inside `parent` becomes a paragraph saying `value`. */
const retypeIn = (parent: string, index: number, value: string): PageEdit => ({
  ...retype(index, value),
  parent,
  blocks: [
    {
      kind: "new",
      data: { type: "paragraph", inline: [{ type: "text", value }] },
      continues: `${parent}.${index}`,
      children: [],
    },
  ],
});

const fileText = (path: string) => readFile(join(nest.path, path), "utf8");

/** "deep" inside `depth` marks and links, each inside the one before. */
function nestedFormatting(depth: number): PageEdit["blocks"][number] {
  const kinds = ["emphasis", "strong", "strike"] as const;
  let inline: object = { type: "text", value: "deep" };
  for (let level = 0; level < depth; level += 1) {
    inline =
      level % 4 === 3
        ? { type: "link", href: "https://example.com", title: null, children: [inline] }
        : { type: kinds[level % 4], children: [inline] };
  }
  return {
    kind: "new",
    data: { type: "paragraph", inline: [inline] },
    continues: "b0",
    children: [],
  } as PageEdit["blocks"][number];
}

/** A paragraph inside `depth - 1` quotes, each inside the one before: `depth` blocks in all. */
function nestedBlocks(depth: number): PageEdit["blocks"][number] {
  let block: object = {
    kind: "new",
    data: { type: "paragraph", inline: [{ type: "text", value: "deep" }] },
    continues: null,
    children: [],
  };
  for (let level = 1; level < depth; level += 1) {
    block = { kind: "new", data: { type: "quote" }, continues: null, children: [block] };
  }
  return block as PageEdit["blocks"][number];
}

const blocksTooDeep = {
  error: { code: "blocks-too-deep", message: "Blocks are nested more than 32 levels deep." },
};

const tooDeep = {
  error: {
    code: "formatting-too-deep",
    message: "Formatting is nested more than 32 levels deep.",
  },
};

/** Moves `from` to `to` with Nido's move, which takes an ID kept in Nido's records along. */
async function moveInNido(from: string, to: string) {
  const url = `/v1/nests/${nest.id}/moves`;
  const { id } = (await app.inject({ method: "POST", url, payload: { from, to } })).json<{
    id: string;
  }>();
  const state = async () =>
    (await app.inject({ method: "GET", url: `${url}/${id}` })).json<MovePreview>();
  while ((await state()).state === "planning") await Bun.sleep(10);
  await app.inject({ method: "POST", url: `${url}/${id}/run`, payload: { confirmed: true } });
  while ((await state()).state === "running") await Bun.sleep(10);
  expect((await state()).state).toBe("complete");
}

/** A Markdown file with an ID, and the document Nido reads from it. */
async function page(path: string, body: string) {
  await writeFile(join(nest.path, path), body);
  const { id } = await identify(path);
  return { id, document: await read(path) };
}

describe("POST /v1/nests/:nestId/items/document/edits", () => {
  test("saves the edits and answers the new revision, the place and the text change", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n\nthree\n");
    const response = await save({
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      edits: [retype(1, "TWO")],
    });
    expect(response.statusCode).toBe(200);
    const answer = response.json<PageSaveAnswer>();
    const text = await fileText("inbox/plan.md");
    expect(text).toEndWith("one\n\nTWO\n\nthree\n");
    expect(answer).toMatchObject({
      status: "saved",
      nestId: nest.id,
      path: "inbox/plan.md",
      retake: [],
      report: {
        fromOutside: false,
        keptBoth: [],
        kept: [],
        keptAgainstDelete: [],
        tableRows: [],
        strayCellsDropped: 0,
      },
    });
    if (answer.status !== "saved") throw new Error(answer.status);
    // The browser's start text becomes the file's text with the change, and the revision is the
    // one a read now answers.
    const { from, to, text: inserted } = answer.change;
    expect(document.text.slice(0, from) + inserted + document.text.slice(to)).toBe(text);
    expect(answer.revision).toBe((await read("inbox/plan.md")).revision);
  });

  test("asks for the start text when the file changed, and merges with it", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    const outside = (await fileText("inbox/plan.md")) + "\nadded elsewhere\n";
    await writeFile(join(nest.path, "inbox/plan.md"), outside);
    const body = {
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      edits: [retype(1, "TWO")],
    };

    const asked = await save(body);
    expect(asked.statusCode).toBe(409);
    expect(asked.json<PageSaveAnswer>()).toEqual({ status: "send-start-text" });
    expect(await fileText("inbox/plan.md")).toBe(outside);

    const merged = await save({ ...body, startText: document.text, startBom: document.bom });
    expect(merged.statusCode).toBe(200);
    expect(merged.json<PageSaveAnswer>()).toMatchObject({
      status: "saved",
      report: { fromOutside: true },
    });
    expect(await fileText("inbox/plan.md")).toEndWith("one\n\nTWO\n\nadded elsewhere\n");
  });

  // The second edit uses the block positions the editor saw before the outside insertion.
  test("returns the editor’s version so the next edit stays in the intended paragraph", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n\nthree\n");
    const outside = (await fileText("inbox/plan.md")).replace("one\n", "top\n\none\n");
    await writeFile(join(nest.path, "inbox/plan.md"), outside);
    const first = (
      await save({
        path: "inbox/plan.md",
        id,
        revision: document.revision,
        startText: document.text,
        startBom: document.bom,
        edits: [retype(1, "TWO")],
      })
    ).json<PageSaveAnswer>();
    if (first.status !== "saved" || first.own === undefined) throw new Error("no own edits");
    const { revision, change, retake } = first.own;
    expect(first.own.document).toBeUndefined();
    expect(retake).toEqual([]);
    const own = document.text.slice(0, change.from) + change.text + document.text.slice(change.to);
    expect(own).toEndWith("one\n\nTWO\n\nthree\n");

    const second = await save({
      path: "inbox/plan.md",
      id,
      revision,
      startText: own,
      startBom: document.bom,
      edits: [retype(2, "THREE")],
    });
    expect(second.json<PageSaveAnswer>()).toMatchObject({ status: "saved" });
    expect(await fileText("inbox/plan.md")).toEndWith("top\n\none\n\nTWO\n\nTHREE\n");
  });

  test("returns the parsed document when Core interprets the editor’s changes differently", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n\nthree\n");
    const outside = (await fileText("inbox/plan.md")).replace("one\n", "top\n\none\n");
    await writeFile(join(nest.path, "inbox/plan.md"), outside);
    const html: PageEdit = {
      parent: null,
      from: 1,
      to: 2,
      blocks: [
        {
          kind: "new",
          data: {
            type: "paragraph",
            inline: [
              { type: "html", source: "<div>" },
              { type: "text", value: " x" },
            ],
          },
          continues: "b1",
          children: [],
        },
      ],
    };
    const answer = (
      await save({
        path: "inbox/plan.md",
        id,
        revision: document.revision,
        startText: document.text,
        startBom: document.bom,
        edits: [html],
      })
    ).json<PageSaveAnswer>();
    if (answer.status !== "saved" || answer.own === undefined) throw new Error("no own edits");
    expect(answer.own.retake).toEqual([{ parent: null, from: 1, to: 2, sent: 1 }]);
    const own = answer.own.document;
    if (own === undefined) throw new Error("no document");
    const { change } = answer.own;
    expect(own.text).toBe(
      document.text.slice(0, change.from) + change.text + document.text.slice(change.to),
    );
    expect(own.revision).toBe(answer.own.revision);
    expect(own.blocks.map((block) => block.data.type)).toEqual([
      "paragraph",
      "opaque",
      "paragraph",
    ]);
  });

  test("refuses a start text that doesn't give the start revision", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    await appendFile(join(nest.path, "inbox/plan.md"), "\nchanged\n");
    const changed = await fileText("inbox/plan.md");
    const response = await save({
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      startText: "not what was read\n",
      edits: [retype(1, "TWO")],
    });
    expect(response.statusCode).toBe(409);
    expect(response.json<PageSaveAnswer>()).toEqual({ status: "start-text-mismatch" });
    expect(await fileText("inbox/plan.md")).toBe(changed);
  });

  test("names each edit it refuses and writes nothing", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    const before = await fileText("inbox/plan.md");
    const response = await save({
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      edits: [retype(1, "TWO"), { parent: "b9", from: 0, to: 0, blocks: [] }],
    });
    expect(response.statusCode).toBe(422);
    expect(response.json<PageSaveAnswer>()).toMatchObject({
      status: "refused",
      refused: [{ edit: 1, reason: "malformed" }],
    });
    expect(await fileText("inbox/plan.md")).toBe(before);
  });

  test("answers read-only for a read-only file, and saves it anyway when asked", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    const file = join(nest.path, "inbox/plan.md");
    await chmod(file, 0o444);
    const body = {
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      edits: [retype(1, "TWO")],
    };

    const refused = await save(body);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<PageSaveAnswer>()).toEqual({ status: "read-only" });

    const saved = await save({ ...body, saveAnyway: true });
    expect(saved.json<PageSaveAnswer>().status).toBe("saved");
    expect(await fileText("inbox/plan.md")).toEndWith("one\n\nTWO\n");
    // It stays read-only.
    expect((await stat(file)).mode & 0o777).toBe(0o444);
  });

  test("finds a renamed Page by its ID", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    await rename(join(nest.path, "inbox/plan.md"), join(nest.path, "inbox/renamed.md"));
    const response = await save({
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      edits: [retype(1, "TWO")],
    });
    expect(response.json<PageSaveAnswer>()).toMatchObject({
      status: "saved",
      path: "inbox/renamed.md",
    });
    expect(await fileText("inbox/renamed.md")).toEndWith("one\n\nTWO\n");
  });

  test("finds another item's place taken: saves the Page where its ID is", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    await rename(join(nest.path, "inbox/plan.md"), join(nest.path, "inbox/renamed.md"));
    // Something else now has the old name.
    await writeFile(join(nest.path, "inbox/plan.md"), "another file\n");
    const response = await save({
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      edits: [retype(1, "TWO")],
    });
    expect(response.json<PageSaveAnswer>()).toMatchObject({
      status: "saved",
      path: "inbox/renamed.md",
    });
    expect(await fileText("inbox/plan.md")).toBe("another file\n");
  });

  test("finds a renamed file inside a Git repository by the ID in Nido's records", async () => {
    const path = "code/app/README.md";
    const ensured = await identify(path);
    expect(ensured.store).toBe("records");
    const document = await read(path);
    // Nido's rename takes the record along; the file itself holds no ID.
    await moveInNido(path, "code/app/ABOUT.md");
    const response = await save({
      path,
      id: ensured.id,
      revision: document.revision,
      edits: [retype(1, "Edited in Nido.")],
    });
    expect(response.json<PageSaveAnswer>()).toMatchObject({
      status: "saved",
      path: "code/app/ABOUT.md",
    });
    // Nothing is written into the file but the edit.
    expect(await fileText("code/app/ABOUT.md")).toBe("# App\n\nEdited in Nido.\n");
  });

  test("finds a file inside a Git repository renamed on disk, with no daemon to refresh the catalog", async () => {
    await refreshNestCatalog(nest.path, { source: "startup" });
    const path = "code/app/README.md";
    const ensured = await identify(path);
    const document = await read(path);
    // Only the catalog moves the record along, once it's refreshed.
    await rename(join(nest.path, path), join(nest.path, "code/app/ABOUT.md"));
    const response = await save({
      path,
      id: ensured.id,
      revision: document.revision,
      edits: [retype(1, "Edited in Nido.")],
    });
    expect(response.json<PageSaveAnswer>()).toMatchObject({
      status: "saved",
      path: "code/app/ABOUT.md",
    });
    expect(await fileText("code/app/ABOUT.md")).toBe("# App\n\nEdited in Nido.\n");
  });

  test('answers "not found" for an ID that is nowhere', async () => {
    const { document } = await page("inbox/plan.md", "one\n\ntwo\n");
    for (const path of ["inbox/plan.md", "inbox/nowhere.md"]) {
      const response = await save({
        path,
        id: "019a0000-0000-7000-8000-000000000000",
        revision: document.revision,
        edits: [retype(1, "TWO")],
      });
      expect(response.statusCode, path).toBe(404);
      expect(response.json<PageSaveAnswer>(), path).toEqual({ status: "not-found" });
    }
  });

  test("two saves at once to one file both go through, one after the other", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n\nthree\n");
    // Both from the same start. Either can reach the queue first; the other finds the file
    // changed and merges.
    const body = {
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      startText: document.text,
      startBom: document.bom,
    };
    const [first, second] = await Promise.all([
      save({ ...body, edits: [retype(0, "ONE")] }),
      save({ ...body, edits: [retype(2, "THREE")] }),
    ]);
    const merged = [first, second].map((response) => {
      const answer = response.json<PageSaveAnswer>();
      return answer.status === "saved" ? answer.report.fromOutside : answer.status;
    });
    expect(merged.toSorted()).toEqual([false, true]);
    expect(await fileText("inbox/plan.md")).toEndWith("ONE\n\ntwo\n\nTHREE\n");
  });

  test("takes a save larger than the API's usual 1 MiB", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    // A big paste: thousands of new paragraphs.
    const pasted = Array.from({ length: 7_000 }, (_, index) => ({
      kind: "new" as const,
      data: {
        type: "paragraph" as const,
        inline: [{ type: "text" as const, value: `Pasted paragraph ${index}, with a few words.` }],
      },
      continues: null,
      children: [],
    }));
    const body = {
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      edits: [{ parent: null, from: 2, to: 2, blocks: pasted }],
    };
    expect(JSON.stringify(body).length).toBeGreaterThan(1024 * 1024);
    const response = await save(body);
    expect(response.statusCode).toBe(200);
    expect(await fileText("inbox/plan.md")).toEndWith(
      "two\n\nPasted paragraph 0, with a few words.\n\n" +
        "Pasted paragraph 1, with a few words.\n\n" +
        pasted
          .slice(2)
          .map((block) => block.data.inline[0]!.value)
          .join("\n\n") +
        "\n",
    );
    // Past the route's own limit, it's refused before anything is read.
    const tooLarge = await save({ ...body, edits: [retype(1, "x".repeat(PAGE_SAVE_BODY_LIMIT))] });
    expect(tooLarge.statusCode).toBe(413);
  }, 60_000);

  test("saves formatting nested 32 deep, and refuses 33 deep before writing anything", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n");
    const body = { path: "inbox/plan.md", id, revision: document.revision };
    const edit = (depth: number) => ({
      parent: null,
      from: 0,
      to: 1,
      blocks: [nestedFormatting(depth)],
    });

    const before = await fileText("inbox/plan.md");
    const refused = await save({ ...body, edits: [edit(MAX_FORMATTING_DEPTH + 1)] });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<unknown>()).toEqual(tooDeep);
    expect(await fileText("inbox/plan.md")).toBe(before);

    // Inside a list item nested in a list, too.
    const inList = await save({
      ...body,
      edits: [
        {
          parent: null,
          from: 0,
          to: 1,
          blocks: [
            {
              kind: "new",
              data: { type: "list", ordered: false, start: null },
              continues: null,
              children: [
                {
                  kind: "new",
                  data: { type: "list-item", checked: null, inline: [] },
                  continues: null,
                  children: [nestedFormatting(MAX_FORMATTING_DEPTH + 1)],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(inList.json<unknown>()).toEqual(tooDeep);
    expect(await fileText("inbox/plan.md")).toBe(before);

    const saved = await save({ ...body, edits: [edit(MAX_FORMATTING_DEPTH)] });
    expect(saved.statusCode).toBe(200);
    expect(await fileText("inbox/plan.md")).toContain("deep");
  });

  test("counts formatting in any field of a block, as a callout's title holds", async () => {
    const { id, document } = await page("inbox/plan.md", "> [!NOTE] Title\n> One.\n");
    const before = await fileText("inbox/plan.md");
    const deep = nestedFormatting(MAX_FORMATTING_DEPTH + 1);
    if (deep.kind !== "new" || !("inline" in deep.data)) throw new Error("not a paragraph");
    const response = await save({
      path: "inbox/plan.md",
      id,
      revision: document.revision,
      edits: [
        {
          parent: null,
          from: 0,
          to: 1,
          blocks: [
            {
              kind: "new",
              data: { type: "callout", kind: "note", title: deep.data.inline },
              continues: "b0",
              children: [],
            },
          ],
        },
      ],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<unknown>()).toEqual(tooDeep);
    expect(await fileText("inbox/plan.md")).toBe(before);
  });

  test("refuses a hand-made body nested 10,000 deep at once, and goes on answering", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n");
    const before = await fileText("inbox/plan.md");
    // Written out by hand, as a client other than the editor could send it.
    const depth = 10_000;
    const inline = `${'{"type":"strong","children":['.repeat(depth)}{"type":"text","value":"deep"}${"]}".repeat(depth)}`;
    const payload = `{"path":"inbox/plan.md","id":"${id}","revision":"${document.revision}","edits":[{"parent":null,"from":0,"to":1,"blocks":[{"kind":"new","data":{"type":"paragraph","inline":[${inline}]},"continues":"b0","children":[]}]}]}`;
    const started = performance.now();
    const refused = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/document/edits`,
      headers: { "content-type": "application/json" },
      payload,
    });
    // Measured at about 25ms. Before the limit, 2,000 deep was still writing after 5 minutes.
    expect(performance.now() - started).toBeLessThan(2000);
    expect(refused.statusCode).toBe(400);
    expect(refused.json<unknown>()).toEqual(tooDeep);
    expect(await fileText("inbox/plan.md")).toBe(before);
    expect((await read("inbox/plan.md")).revision).toBe(document.revision);
  });

  test("saves blocks nested 32 deep, and refuses 33 deep before writing anything", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n");
    const body = { path: "inbox/plan.md", id, revision: document.revision };
    const edit = (depth: number) => ({
      parent: null,
      from: 0,
      to: 1,
      blocks: [nestedBlocks(depth)],
    });
    const before = await fileText("inbox/plan.md");
    const refused = await save({ ...body, edits: [edit(MAX_BLOCK_DEPTH + 1)] });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<unknown>()).toEqual(blocksTooDeep);
    expect(await fileText("inbox/plan.md")).toBe(before);

    const saved = await save({ ...body, edits: [edit(MAX_BLOCK_DEPTH)] });
    expect(saved.statusCode).toBe(200);
    expect(await fileText("inbox/plan.md")).toContain(`${"> ".repeat(MAX_BLOCK_DEPTH - 1)}deep`);
  });

  test("refuses a hand-made body with blocks 10,000 deep at once, and goes on answering", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n");
    const before = await fileText("inbox/plan.md");
    // Written out by hand. On `main`, 10,000 deep answered 500.
    const depth = 10_000;
    const quote = '{"kind":"new","data":{"type":"quote"},"continues":null,"children":[';
    const paragraph =
      '{"kind":"new","data":{"type":"paragraph","inline":[]},"continues":null,"children":[]}';
    const block = `${quote.repeat(depth - 1)}${paragraph}${"]}".repeat(depth - 1)}`;
    const payload = `{"path":"inbox/plan.md","id":"${id}","revision":"${document.revision}","edits":[{"parent":null,"from":0,"to":1,"blocks":[${block}]}]}`;
    const started = performance.now();
    const refused = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/document/edits`,
      headers: { "content-type": "application/json" },
      payload,
    });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(refused.statusCode).toBe(400);
    expect(refused.json<unknown>()).toEqual(blocksTooDeep);
    expect(await fileText("inbox/plan.md")).toBe(before);
    expect((await read("inbox/plan.md")).revision).toBe(document.revision);
  });

  test("refuses a path outside the Nest", async () => {
    const response = await save({
      path: "../outside.md",
      id: "019a0000-0000-7000-8000-000000000000",
      revision: "0".repeat(64),
      edits: [],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: { code: string } }>().error.code).toBe("outside-root");
  });

  describe("a source block edit", () => {
    const MATH = ":::{math} euler\ne = 1\n:::\n";
    const sent = (text: unknown, name: unknown) => ({
      parent: null,
      from: 0,
      to: 1,
      blocks: [
        { kind: "new", data: { type: "source", text, name }, continues: "b0", children: [] },
      ],
    });

    test("saves a fence's typed body and new name, its first line otherwise kept", async () => {
      const { id, document } = await page("inbox/math.md", MATH);
      const response = await save({
        path: "inbox/math.md",
        id,
        revision: document.revision,
        edits: [sent("e = 2", "mermaid")],
      });
      expect(response.statusCode).toBe(200);
      expect(await fileText("inbox/math.md")).toEndWith(":::{mermaid} euler\ne = 2\n:::\n");
    });

    test("answers 400 for text or a name of the wrong shape", async () => {
      const { id, document } = await page("inbox/math.md", MATH);
      const body = { path: "inbox/math.md", id, revision: document.revision };
      for (const edit of [sent(5, null), sent("x", 5), sent(null, null)]) {
        const response = await save({ ...body, edits: [edit] });
        expect(response.statusCode, JSON.stringify(edit)).toBe(400);
      }
      expect(await fileText("inbox/math.md")).toEndWith(MATH);
    });
  });

  describe("a named block edit", () => {
    const NAMED = ":::{details} More\n:open:\n\nOne.\n:::\n";
    /** The named block at b0 with a new name and argument, its body kept and a paragraph added. */
    const sent = (name: unknown, argument: unknown) => ({
      parent: null,
      from: 0,
      to: 1,
      blocks: [
        {
          kind: "new",
          data: { type: "colon-fence", name, argument },
          continues: "b0",
          children: [
            { kind: "keep", key: "b0.0" },
            {
              kind: "new",
              data: { type: "paragraph", inline: [{ type: "text", value: "Two." }] },
              continues: null,
              children: [],
            },
          ],
        },
      ],
    });

    test("saves a new argument and body, its option lines kept", async () => {
      const { id, document } = await page("inbox/named.md", NAMED);
      const response = await save({
        path: "inbox/named.md",
        id,
        revision: document.revision,
        edits: [sent("details", "Less")],
      });
      expect(response.statusCode).toBe(200);
      expect(await fileText("inbox/named.md")).toEndWith(
        ":::{details} Less\n:open:\n\nOne.\n\nTwo.\n:::\n",
      );
    });

    test("answers 400 for a name or argument of the wrong shape", async () => {
      const { id, document } = await page("inbox/named.md", NAMED);
      const body = { path: "inbox/named.md", id, revision: document.revision };
      for (const edit of [sent("", null), sent(5, null), sent("details", 5)]) {
        const response = await save({ ...body, edits: [edit] });
        expect(response.statusCode, JSON.stringify(edit)).toBe(400);
      }
      expect(await fileText("inbox/named.md")).toEndWith(NAMED);
    });

    test("a new one with the Markdown it was read from is written that way", async () => {
      const { id, document } = await page("inbox/named.md", "Above.\n");
      const response = await save({
        path: "inbox/named.md",
        id,
        revision: document.revision,
        edits: [
          {
            parent: null,
            from: 1,
            to: 1,
            blocks: [
              {
                kind: "new",
                data: {
                  type: "colon-fence",
                  name: "details",
                  argument: "More",
                  readFrom: { text: NAMED.trimEnd(), front: "" },
                },
                continues: null,
                children: [
                  {
                    kind: "new",
                    data: { type: "paragraph", inline: [{ type: "text", value: "Back." }] },
                    continues: null,
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      });
      expect(response.statusCode).toBe(200);
      expect(await fileText("inbox/named.md")).toEndWith(
        "Above.\n\n:::{details} More\n:open:\n\nBack.\n:::\n",
      );
    });
  });

  describe("a callout edit", () => {
    const CALLOUT = "> [!NOTE] Title\n> One.\n";
    /** The callout at b0 with a new kind and title, its body kept. */
    const firstLine = (kind: unknown, title: unknown) => ({
      parent: null,
      from: 0,
      to: 1,
      blocks: [
        {
          kind: "new",
          data: { type: "callout", kind, title },
          continues: "b0",
          children: [{ kind: "keep", key: "b0.0" }],
        },
      ],
    });

    test("saves a new kind and title", async () => {
      const { id, document } = await page("inbox/callout.md", CALLOUT);
      const response = await save({
        path: "inbox/callout.md",
        id,
        revision: document.revision,
        edits: [firstLine("tip", [{ type: "text", value: "Better" }])],
      });
      expect(response.statusCode).toBe(200);
      expect(await fileText("inbox/callout.md")).toEndWith("> [!TIP] Better\n> One.\n");
    });

    test("saves a paragraph in a callout's body, with the callout as the parent", async () => {
      const { id, document } = await page("inbox/callout.md", CALLOUT);
      const response = await save({
        path: "inbox/callout.md",
        id,
        revision: document.revision,
        edits: [retypeIn("b0", 0, "ONE")],
      });
      expect(response.statusCode).toBe(200);
      expect(await fileText("inbox/callout.md")).toEndWith("> [!NOTE] Title\n> ONE\n");
    });

    test("writes a new callout as the Markdown it was read from: in its fence, its option lines kept", async () => {
      const { id, document } = await page("inbox/callout.md", CALLOUT);
      const fenced = ":::{warning} Fenced\n:class: wide\n\nBody.\n:::";
      const response = await save({
        path: "inbox/callout.md",
        id,
        revision: document.revision,
        edits: [
          {
            parent: null,
            from: 1,
            to: 1,
            blocks: [
              {
                kind: "new",
                data: {
                  type: "callout",
                  kind: "warning",
                  title: [{ type: "text", value: "Fenced" }],
                  readFrom: { text: fenced, front: "" },
                },
                continues: null,
                children: [
                  {
                    kind: "new",
                    data: { type: "paragraph", inline: [{ type: "text", value: "Body!" }] },
                    continues: null,
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      });
      expect(response.statusCode).toBe(200);
      expect(await fileText("inbox/callout.md")).toEndWith(
        "> One.\n\n:::{warning} Fenced\n:class: wide\n\nBody!\n:::\n",
      );
    });

    test("answers 400 for a kind or title of the wrong shape", async () => {
      const { id, document } = await page("inbox/callout.md", CALLOUT);
      const body = { path: "inbox/callout.md", id, revision: document.revision };
      for (const edit of [firstLine("", []), firstLine(5, []), firstLine("tip", "Better")]) {
        const response = await save({ ...body, edits: [edit] });
        expect(response.statusCode, JSON.stringify(edit)).toBe(400);
      }
      expect(await fileText("inbox/callout.md")).toEndWith(CALLOUT);
    });
  });

  describe("a table edit", () => {
    const TABLE = "| Name | Qty |\n|---|--:|\n| apple | 1 |\n";
    /** The table at b0 with cell row 1, column 0 changed to `value`. */
    const cellEdit = (value: string): PageEdit => ({
      parent: null,
      from: 0,
      to: 1,
      blocks: [
        {
          kind: "new",
          data: {
            type: "table",
            align: [
              { kind: "keep", column: 0 },
              { kind: "keep", column: 1 },
            ],
            rows: [
              [
                { kind: "keep", row: 0, column: 0 },
                { kind: "keep", row: 0, column: 1 },
              ],
              [
                { kind: "new", inline: [{ type: "text", value }] },
                { kind: "keep", row: 1, column: 1 },
              ],
            ],
          },
          continues: "b0",
          children: [],
        },
      ],
    });

    test("is saved lined up, with Column padding on by default", async () => {
      const { id, document } = await page("inbox/table.md", TABLE);
      const response = await save({
        path: "inbox/table.md",
        id,
        revision: document.revision,
        edits: [cellEdit("fig")],
      });
      expect(response.statusCode).toBe(200);
      expect(await fileText("inbox/table.md")).toEndWith(
        "| Name | Qty |\n| ---- | --: |\n| fig  |   1 |\n",
      );
    });

    test("with Column padding off, changes only the edited cell", async () => {
      await app.inject({
        method: "PATCH",
        url: "/v1/settings",
        payload: { set: { "editor.tableColumnPadding": false } },
      });
      const { id, document } = await page("inbox/table.md", TABLE);
      const response = await save({
        path: "inbox/table.md",
        id,
        revision: document.revision,
        edits: [cellEdit("fig")],
      });
      expect(response.statusCode).toBe(200);
      expect(await fileText("inbox/table.md")).toEndWith(
        "| Name | Qty |\n|---|--:|\n| fig   | 1 |\n",
      );
    });

    test("a restore follows Column padding too", async () => {
      await app.inject({
        method: "PATCH",
        url: "/v1/settings",
        payload: { set: { "editor.tableColumnPadding": false } },
      });
      const { id, document } = await page("inbox/table.md", TABLE);
      await rm(join(nest.path, "inbox/table.md"));
      const response = await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/items/document/restore`,
        payload: {
          path: "inbox/table.md",
          id,
          startText: document.text,
          startBom: document.bom,
          edits: [cellEdit("fig")],
        },
      });
      expect(response.statusCode).toBe(201);
      expect(await fileText("inbox/table.md")).toEndWith(
        "| Name | Qty |\n|---|--:|\n| fig   | 1 |\n",
      );
    });

    test("answers 400 for a cell or an alignment of the wrong shape", async () => {
      const { id, document } = await page("inbox/table.md", TABLE);
      const body = { path: "inbox/table.md", id, revision: document.revision };
      const table = (data: object) => [
        {
          parent: null,
          from: 0,
          to: 1,
          blocks: [{ kind: "new", data, continues: "b0", children: [] }],
        },
      ];
      for (const data of [
        { type: "table", align: [], rows: [[{ kind: "keep", row: "0", column: 0 }]] },
        { type: "table", align: [], rows: [[{ kind: "new" }]] },
        { type: "table", align: [{ kind: "new", align: "middle" }], rows: [] },
        { type: "table", align: [{ kind: "keep" }], rows: [] },
        { type: "table", rows: [] },
      ]) {
        const response = await save({ ...body, edits: table(data) });
        expect(response.statusCode, JSON.stringify(data)).toBe(400);
      }
      expect(await fileText("inbox/table.md")).toEndWith(TABLE);
    });
  });

  // The second save returns the first save's pairs with their keys in the newly written file.
  test("answers the pairs an earlier save kept by key in the file this save wrote", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n\nthree\n");
    const path = "inbox/plan.md";
    await writeFile(
      join(nest.path, path),
      (await fileText(path)).replace("two\n", "two outside\n"),
    );
    const first = (
      await save({
        path,
        id,
        revision: document.revision,
        startText: document.text,
        startBom: document.bom,
        edits: [retype(1, "two here")],
      })
    ).json<PageSaveAnswer>();
    if (first.status !== "saved" || first.own === undefined) throw new Error("no own edits");
    expect(first.report.keptBoth).toEqual([{ theirs: ["b1"], mine: ["b2"] }]);
    const { change } = first.own;
    const own = document.text.slice(0, change.from) + change.text + document.text.slice(change.to);
    const keptBefore = {
      revision: first.revision,
      keptBoth: first.report.keptBoth,
      tableRows: first.report.tableRows,
    };
    const second = (
      await save({
        path,
        id,
        revision: first.own.revision,
        startText: own,
        startBom: document.bom,
        edits: [
          {
            parent: null,
            from: 0,
            to: 1,
            blocks: [
              {
                kind: "new",
                data: { type: "paragraph", inline: [{ type: "text", value: "top" }] },
                continues: null,
                children: [],
              },
              retype(0, "ONE").blocks[0]!,
            ],
          },
        ],
        keptBefore,
      })
    ).json<PageSaveAnswer>();
    expect(await fileText(path)).toEndWith("top\n\nONE\n\ntwo outside\n\ntwo here\n\nthree\n");
    expect(second).toMatchObject({
      status: "saved",
      report: { keptBoth: [{ theirs: ["b2"], mine: ["b3"] }], keptBeforeUnplaced: 0 },
    });
  });

  test("answers 400 for pairs carried past their bounds or with keys that aren't keys", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    const body = { path: "inbox/plan.md", id, revision: document.revision, edits: [] };
    const pair = { theirs: ["b0"], mine: ["b1"] };
    const keptBefore = { revision: document.revision, keptBoth: [pair], tableRows: [] };
    for (const wrong of [
      { ...keptBefore, keptBoth: Array.from({ length: 101 }, () => pair) },
      { ...keptBefore, keptBoth: [{ theirs: ["b0"], mine: ["../b1"] }] },
      { ...keptBefore, keptBoth: [{ theirs: [`b${"1".repeat(64)}`], mine: ["b1"] }] },
      { ...keptBefore, tableRows: [{ table: "b0", rows: [{ kind: "kept-both", theirs: 1 }] }] },
      { ...keptBefore, revision: "" },
      { keptBoth: [pair], tableRows: [] },
    ]) {
      const response = await save({ ...body, keptBefore: wrong });
      expect(response.statusCode, JSON.stringify(wrong).slice(0, 200)).toBe(400);
    }
    expect((await save({ ...body, keptBefore })).statusCode).toBe(200);
  });

  test("answers 400 for a malformed save and 404 for another Nest", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    const body = { path: "inbox/plan.md", id, revision: document.revision };
    for (const edits of [
      [{ parent: null, from: 0, to: 1, blocks: [{ kind: "new", data: { type: "table" } }] }],
      [{ parent: null, from: -1, to: 1, blocks: [] }],
      "not a list",
    ]) {
      const response = await save({ ...body, edits });
      expect(response.statusCode, JSON.stringify(edits)).toBe(400);
    }
    expect((await save({ ...body, edits: [] }, "another-nest")).statusCode).toBe(404);
  });

  test("answers 400 for a value of the wrong type, without changing it into the right one", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    const before = await fileText("inbox/plan.md");
    const body = { path: "inbox/plan.md", id, revision: document.revision };
    const paragraph = (data: object) => [
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [{ kind: "new", data, continues: "b1", children: [] }],
      },
    ];
    for (const wrong of [
      { edits: paragraph({ type: "paragraph", inline: [{ type: "text", value: null }] }) },
      { edits: paragraph({ type: "paragraph", inline: [{ type: "text", value: 5 }] }) },
      { edits: paragraph({ type: "paragraph" }) },
      { edits: paragraph({ type: "heading", inline: [] }) },
      { edits: paragraph({ type: "list-item", checked: "true", inline: [] }) },
      { edits: paragraph({ type: "paragraph", inline: [{ type: "link", children: [] }] }) },
      { edits: [{ parent: null, from: "1", to: 2, blocks: [] }] },
      { edits: [], saveAnyway: "yes" },
    ]) {
      const response = await save({ ...body, ...wrong });
      expect(response.statusCode, JSON.stringify(wrong)).toBe(400);
    }
    expect(await fileText("inbox/plan.md")).toBe(before);
  });

  describe("answers Core gives only for files this test can't make", () => {
    /** An app with only the save routes, whose Core save answers `status`. */
    async function appAnswering(status: "changed-again" | "not-permitted") {
      await app.close();
      app = createBareRoutesApp();
      const headCache = createPageHeadCache();
      const hub = createNestChangeHub();
      app.addHook("preClose", async () => hub.close());
      const idMaps = createKeptIdMaps(hub, createKeptCatalogs(hub, headCache, counts), counts);
      await registerPageSaveRoutes(app, {
        homePath,
        headCache,
        idMaps,
        save: async () => ({ status }),
      });
    }

    test("a restore still answers restored when the catalog stays busy after the write", async () => {
      const path = "inbox/busy.md";
      const { id, document } = await page(path, "one\n");
      await rm(join(nest.path, path));
      await app.close();
      app = createBareRoutesApp();
      const headCache = createPageHeadCache();
      const hub = createNestChangeHub();
      app.addHook("preClose", async () => hub.close());
      const idMaps = createKeptIdMaps(hub, createKeptCatalogs(hub, headCache, counts), counts);
      await registerPageSaveRoutes(app, {
        homePath,
        headCache,
        idMaps,
        refreshCatalog: () => Promise.reject(new Error("The catalog is busy")),
      });
      const response = await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/items/document/restore`,
        payload: { path, id, startText: document.text, startBom: document.bom, edits: [] },
      });
      expect(response.statusCode).toBe(201);
      expect(await fileText(path)).toBe(document.text);
    });

    // Delete the Page after writing it to make the optional document unavailable.
    test("reports a successful save without own if the optional document can’t be built", async () => {
      const path = "inbox/plan.md";
      const { id, document } = await page(path, "one\n\ntwo\n\nthree\n");
      const outside = (await fileText(path)).replace("one\n", "top\n\none\n");
      await writeFile(join(nest.path, path), outside);
      let written = "";
      await app.close();
      app = createBareRoutesApp();
      const headCache = createPageHeadCache();
      const hub = createNestChangeHub();
      app.addHook("preClose", async () => hub.close());
      const idMaps = createKeptIdMaps(hub, createKeptCatalogs(hub, headCache, counts), counts);
      await registerPageSaveRoutes(app, {
        homePath,
        headCache,
        idMaps,
        save: async (...args) => {
          const outcome = await savePageFile(...args);
          if (outcome.status !== "saved" || outcome.own === undefined) return outcome;
          written = await fileText(path);
          await rm(join(nest.path, path));
          // Request a replacement block so the route has to build the document after the file is gone.
          const retake = [{ parent: null, from: 0, to: 1, sent: 0 }];
          return { ...outcome, own: { ...outcome.own, retake } };
        },
      });
      const response = await save({
        path,
        id,
        revision: document.revision,
        startText: document.text,
        startBom: document.bom,
        edits: [retype(1, "TWO")],
      });
      expect(response.statusCode).toBe(200);
      const answer = response.json<PageSaveAnswer>();
      expect(answer).toMatchObject({ status: "saved", report: { fromOutside: true } });
      expect(answer).not.toHaveProperty("own");
      expect(written).toEndWith("top\n\none\n\nTWO\n\nthree\n");
    });

    for (const [status, code] of [
      ["changed-again", 409],
      ["not-permitted", 403],
    ] as const) {
      test(status, async () => {
        const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
        await appAnswering(status);
        const response = await save({
          path: "inbox/plan.md",
          id,
          revision: document.revision,
          edits: [retype(1, "TWO")],
        });
        expect(response.statusCode).toBe(code);
        expect(response.json<PageSaveAnswer>()).toEqual({ status });
      });
    }
  });
});

describe("POST /v1/nests/:nestId/items/document/restore", () => {
  const restore = (payload: object, nestId = nest.id) =>
    app.inject({ method: "POST", url: `/v1/nests/${nestId}/items/document/restore`, payload });

  /** A Page with an ID, read, then deleted: the restore's body without its edits. */
  async function deleted(path: string, body: string) {
    const { id, document } = await page(path, body);
    await rm(join(nest.path, path));
    return {
      path,
      id,
      startText: document.text,
      startBom: document.bom,
      revision: document.revision,
    };
  }

  test("puts a deleted Page back where it was, with the edits made since", async () => {
    const { revision, ...body } = await deleted("inbox/plan.md", "one\n\ntwo\n");
    const response = await restore({ ...body, edits: [retype(1, "TWO")] });
    expect(response.statusCode).toBe(201);
    const answer = response.json<PageRestoreAnswer>();
    expect(answer).toMatchObject({
      status: "restored",
      nestId: nest.id,
      path: "inbox/plan.md",
      beside: false,
    });
    const text = await fileText("inbox/plan.md");
    expect(text).toBe(body.startText.replace("two", "TWO"));
    if (answer.status !== "restored") throw new Error(answer.status);
    const { from, to, text: inserted } = answer.change;
    expect(body.startText.slice(0, from) + inserted + body.startText.slice(to)).toBe(text);
    expect(answer.revision).not.toBe(revision);
    expect(answer.revision).toBe((await read("inbox/plan.md")).revision);
    // Its ID came back in its frontmatter, so Nido finds it by ID again.
    const found = await app.inject({ method: "GET", url: `/v1/items/${body.id}` });
    expect(found.json<ItemDetails>().summary.path).toBe("inbox/plan.md");
  });

  test("refuses formatting nested 33 deep before writing anything", async () => {
    const { revision: _revision, ...body } = await deleted("inbox/plan.md", "one\n");
    const response = await restore({
      ...body,
      edits: [
        { parent: null, from: 0, to: 1, blocks: [nestedFormatting(MAX_FORMATTING_DEPTH + 1)] },
      ],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<unknown>()).toEqual(tooDeep);
    expect(await readdir(join(nest.path, "inbox"))).not.toContain("plan.md");
  });

  test("makes the folder that went with it", async () => {
    await mkdir(join(nest.path, "inbox/trip"));
    const body = await deleted("inbox/trip/plan.md", "Trip.\n");
    await rm(join(nest.path, "inbox/trip"), { recursive: true });
    const response = await restore({ ...body, edits: [] });
    expect(response.json<PageRestoreAnswer>()).toMatchObject({ path: "inbox/trip/plan.md" });
    expect(await fileText("inbox/trip/plan.md")).toBe(body.startText);
  });

  test("puts page.md back into its folder when only page.md was deleted", async () => {
    await mkdir(join(nest.path, "inbox/trip"));
    await writeFile(join(nest.path, "inbox/trip/map.png"), "picture");
    await writeFile(join(nest.path, "inbox/trip/page.md"), "# Trip\n\n![map](map.png)\n");
    const { id } = await identify("inbox/trip");
    const document = await read("inbox/trip");
    await rm(join(nest.path, "inbox/trip/page.md"));
    const response = await restore({
      path: "inbox/trip",
      id,
      startText: document.text,
      startBom: document.bom,
      edits: [],
    });
    expect(response.statusCode).toBe(201);
    expect(response.json<PageRestoreAnswer>()).toMatchObject({ path: "inbox/trip", beside: false });
    expect(await fileText("inbox/trip/page.md")).toBe(document.text);
    expect(await fileText("inbox/trip/map.png")).toBe("picture");
    const found = await app.inject({ method: "GET", url: `/v1/items/${id}` });
    expect(found.json<ItemDetails>().summary.path).toBe("inbox/trip");
  });

  test("never overwrites: a taken place gets the Page beside it, as (restored)", async () => {
    const body = await deleted("inbox/plan.md", "one\n");
    await writeFile(join(nest.path, "inbox/plan.md"), "Another file.\n");
    const response = await restore({ ...body, edits: [] });
    expect(response.json<PageRestoreAnswer>()).toMatchObject({
      status: "restored",
      path: "inbox/plan (restored).md",
      beside: true,
    });
    expect(await fileText("inbox/plan.md")).toBe("Another file.\n");
    expect(await fileText("inbox/plan (restored).md")).toBe(body.startText);
  });

  test("the same Page back at its place gets a save that merges, and no copy", async () => {
    const body = await deleted("inbox/plan.md", "one\n\ntwo\n");
    // Put back elsewhere, with a change of its own.
    await writeFile(join(nest.path, "inbox/plan.md"), `${body.startText}\nadded elsewhere\n`);
    const response = await restore({ ...body, edits: [retype(1, "TWO")] });
    expect(response.statusCode).toBe(200);
    expect(response.json<PageRestoreAnswer>()).toMatchObject({
      status: "saved",
      path: "inbox/plan.md",
      report: { fromOutside: true },
    });
    expect(await fileText("inbox/plan.md")).toEndWith("one\n\nTWO\n\nadded elsewhere\n");
    await expect(stat(join(nest.path, "inbox/plan (restored).md"))).rejects.toThrow();
  });

  describe("a Page in the trash", () => {
    /** A Page with an ID, read, then moved to trash: the restore's body without its edits. */
    async function trashed(path: string, body: string) {
      const { id, document } = await page(path, body);
      const moved = await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/trash`,
        payload: { path },
      });
      expect(moved.statusCode).toBe(200);
      return { path, id, startText: document.text, startBom: document.bom };
    }
    const trashList = async () =>
      (await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/trash` })).json<{
        entries: { id: string }[];
      }>().entries;

    test("comes back from the trash with its ID, then the edits are saved on top", async () => {
      const body = await trashed("inbox/plan.md", "one\n\ntwo\n");
      const response = await restore({ ...body, edits: [retype(1, "TWO")] });
      expect(response.statusCode).toBe(201);
      expect(response.json<PageRestoreAnswer>()).toMatchObject({
        status: "restored",
        nestId: nest.id,
        path: "inbox/plan.md",
        beside: false,
      });
      expect(await fileText("inbox/plan.md")).toBe(body.startText.replace("two", "TWO"));
      expect(await trashList()).toEqual([]);
      const found = await app.inject({ method: "GET", url: `/v1/items/${body.id}` });
      expect(found.json<ItemDetails>().summary.path).toBe("inbox/plan.md");
    });

    test("with no edits, it's a plain restore from the trash", async () => {
      const body = await trashed("inbox/plan.md", "one\n");
      const response = await restore({ ...body, edits: [] });
      expect(response.json<PageRestoreAnswer>()).toMatchObject({
        status: "restored",
        path: "inbox/plan.md",
      });
      expect(await fileText("inbox/plan.md")).toBe(body.startText);
      expect(await trashList()).toEqual([]);
    });

    test("a taken place gets it beside, as (restored), without asking", async () => {
      const body = await trashed("inbox/plan.md", "one\n");
      await writeFile(join(nest.path, "inbox/plan.md"), "Another file.\n");
      const response = await restore({ ...body, edits: [retype(0, "ONE")] });
      expect(response.json<PageRestoreAnswer>()).toMatchObject({
        status: "restored",
        path: "inbox/plan (restored).md",
        beside: true,
      });
      expect(await fileText("inbox/plan.md")).toBe("Another file.\n");
      expect(await fileText("inbox/plan (restored).md")).toEndWith("ONE\n");
      expect(await trashList()).toEqual([]);
    });

    test("back from the trash but its edits not saved: the save's answer says where it is", async () => {
      const body = await trashed("inbox/plan.md", "one\n\ntwo\n");
      await writeFile(join(nest.path, "inbox/plan.md"), "Another file.\n");
      const [entry] = await trashList();
      // The trashed file is read-only, as it was before it went.
      await chmod(join(nest.path, ".nido/trash", entry!.id, "item", "plan.md"), 0o444);
      const response = await restore({ ...body, edits: [retype(1, "TWO")] });
      expect(response.statusCode).toBe(409);
      expect(response.json<PageRestoreAnswer>()).toEqual({
        status: "read-only",
        restored: { path: "inbox/plan (restored).md", beside: true },
      });
      expect(await fileText("inbox/plan (restored).md")).toBe(body.startText);
      expect(await trashList()).toEqual([]);
    });

    test("a Page folder comes back with its pictures", async () => {
      await mkdir(join(nest.path, "inbox/trip"));
      await writeFile(join(nest.path, "inbox/trip/map.png"), "picture");
      await writeFile(join(nest.path, "inbox/trip/page.md"), "# Trip\n\n![map](map.png)\n");
      const { id } = await identify("inbox/trip");
      const document = await read("inbox/trip");
      await app.inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/trash`,
        payload: { path: "inbox/trip" },
      });
      const response = await restore({
        path: "inbox/trip",
        id,
        startText: document.text,
        startBom: document.bom,
        edits: [],
      });
      expect(response.json<PageRestoreAnswer>()).toMatchObject({
        status: "restored",
        path: "inbox/trip",
      });
      expect(await fileText("inbox/trip/map.png")).toBe("picture");
    });
  });

  test("a Page that was moved, not deleted, is saved where it is", async () => {
    const { id, document } = await page("inbox/plan.md", "one\n\ntwo\n");
    await rename(join(nest.path, "inbox/plan.md"), join(nest.path, "inbox/moved.md"));
    const response = await restore({
      path: "inbox/plan.md",
      id,
      startText: document.text,
      startBom: document.bom,
      edits: [retype(1, "TWO")],
    });
    expect(response.json<PageRestoreAnswer>()).toMatchObject({
      status: "saved",
      path: "inbox/moved.md",
    });
    expect(await fileText("inbox/moved.md")).toEndWith("one\n\nTWO\n");
    await expect(stat(join(nest.path, "inbox/plan.md"))).rejects.toThrow();
  });

  test("restores a file inside a Git repository", async () => {
    const path = "code/app/README.md";
    const { id } = await identify(path);
    const document = await read(path);
    // The catalog knows the file, then sees it go, as the folder watcher does: its ID is missing.
    await refreshNestCatalog(nest.path, { source: "startup" });
    await rm(join(nest.path, path));
    await refreshNestCatalog(nest.path, { source: "daemon" });
    expect((await app.inject({ method: "GET", url: `/v1/items/${id}` })).statusCode).toBe(404);
    const response = await restore({
      path,
      id,
      startText: document.text,
      startBom: document.bom,
      edits: [retype(1, "Edited in Nido.")],
    });
    expect(response.json<PageRestoreAnswer>()).toMatchObject({ status: "restored", path });
    expect(await fileText(path)).toBe("# App\n\nEdited in Nido.\n");
    // Its ID lives only in Nido's records, never in the file; it comes back all the same.
    expect(await fileText(path)).not.toContain(id);
    // The catalog takes it as the same item, with its ID, also on the watcher's next refresh.
    const seen = await refreshNestCatalog(nest.path, { source: "daemon" });
    expect(seen.index.entries).toContainEqual(
      expect.objectContaining({ path, id, status: "present" }),
    );
    // Opening it, as the Web app does, gives it the same ID, not a new one.
    const opened = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/identify`,
      payload: { path },
    });
    expect(opened.json()).toMatchObject({ id, created: false });
    const found = await app.inject({ method: "GET", url: `/v1/items/${id}` });
    expect(found.json<ItemDetails>().summary).toMatchObject({ id, path });
  });

  test("names each edit it refuses and writes nothing", async () => {
    const body = await deleted("inbox/plan.md", "one\n");
    const response = await restore({
      ...body,
      edits: [{ parent: "b9", from: 0, to: 0, blocks: [] }],
    });
    expect(response.statusCode).toBe(422);
    expect(response.json<PageRestoreAnswer>()).toMatchObject({ status: "refused" });
    await expect(stat(join(nest.path, "inbox/plan.md"))).rejects.toThrow();
  });

  test("two restores of one Page at once make one file: the second is a save", async () => {
    const { revision: _, ...body } = await deleted("inbox/plan.md", "one\n\ntwo\n\nthree\n");
    const [first, second] = await Promise.all([
      restore({ ...body, edits: [retype(1, "TWO")] }),
      restore({ ...body, edits: [retype(2, "THREE")] }),
    ]);
    const statuses = [first, second].map((response) => response.json<PageRestoreAnswer>().status);
    expect(statuses.toSorted()).toEqual(["restored", "saved"]);
    expect(await fileText("inbox/plan.md")).toEndWith("one\n\nTWO\n\nTHREE\n");
    expect(await readdir(join(nest.path, "inbox"))).not.toContain("plan (restored).md");
  });

  // Windows doesn't refuse a write in a folder by its mode, and root writes anywhere.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "answers 403 not-permitted when the system refuses the write",
    async () => {
      await mkdir(join(nest.path, "inbox/locked"));
      const body = await deleted("inbox/locked/plan.md", "one\n");
      await chmod(join(nest.path, "inbox/locked"), 0o555);
      try {
        const response = await restore({ ...body, edits: [] });
        expect(response.statusCode).toBe(403);
        expect(response.json<PageRestoreAnswer>()).toEqual({ status: "not-permitted" });
      } finally {
        await chmod(join(nest.path, "inbox/locked"), 0o755);
      }
    },
  );

  test("answers 403 not-permitted when a folder above is now a file", async () => {
    await mkdir(join(nest.path, "inbox/trip/days"), { recursive: true });
    const body = await deleted("inbox/trip/days/plan.md", "one\n");
    await rm(join(nest.path, "inbox/trip"), { recursive: true });
    await writeFile(join(nest.path, "inbox/trip"), "A file.\n");
    const response = await restore({ ...body, edits: [] });
    expect(response.statusCode).toBe(403);
    expect(response.json<PageRestoreAnswer>()).toEqual({ status: "not-permitted" });
    expect(await fileText("inbox/trip")).toBe("A file.\n");
  });

  test("takes a restore larger than the API's usual 1 MiB", async () => {
    const big = Array.from({ length: 2_000 }, (_, index) => `${index} ${"word ".repeat(120)}`).join(
      "\n\n",
    );
    const { revision: _, ...body } = await deleted("inbox/plan.md", `${big}\n`);
    const payload = { ...body, edits: [] };
    expect(JSON.stringify(payload).length).toBeGreaterThan(1024 * 1024);
    const response = await restore(payload);
    expect(response.statusCode).toBe(201);
    expect(await fileText("inbox/plan.md")).toBe(body.startText);
  }, 60_000);

  test("answers 400 for a malformed restore, 403 in .git and 404 for another Nest", async () => {
    const body = await deleted("inbox/plan.md", "one\n");
    const { startText: _, ...withoutText } = body;
    expect((await restore({ ...withoutText, edits: [] })).statusCode).toBe(400);
    const { startBom: __, ...withoutBom } = body;
    expect((await restore({ ...withoutBom, edits: [] })).statusCode).toBe(400);
    await expect(stat(join(nest.path, "inbox/plan.md"))).rejects.toThrow();
    const inGit = await restore({ ...body, path: "code/app/.git/notes.md", edits: [] });
    expect(inGit.statusCode).toBe(403);
    expect(inGit.json<{ error: { code: string } }>().error.code).toBe("protected");
    expect((await restore({ ...body, edits: [] }, "another-nest")).statusCode).toBe(404);
  });
});
