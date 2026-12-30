import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

let dir = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-uploads-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  await mkdir(join(nest.path, "inbox/drop/photos"), { recursive: true });
  await writeFile(join(nest.path, "inbox/drop/report.pdf"), "old report");
  await writeFile(join(nest.path, "inbox/drop/photos/old.png"), "old photo");
  app = await createSignedInApp({ homePath: home.homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const read = (path: string) => readFile(join(nest.path, path), "utf8");
const namesIn = async (path: string) => (await readdir(join(nest.path, path))).sort();

const clashes = (body: object, nestId = nest.id) =>
  app.inject({
    method: "POST",
    url: `/v1/nests/${nestId}/uploads/clashes`,
    payload: body,
  });

/** A `multipart/form-data` body as the browser sends it from `FormData`. */
async function formBody(form: FormData): Promise<{ body: Buffer; contentType: string }> {
  const encoded = new Response(form);
  // Read before the body: Bun drops the header once the body is read.
  const contentType = encoded.headers.get("content-type")!;
  return { body: Buffer.from(await encoded.arrayBuffer()), contentType };
}

/** An upload's form: the plan, then a `path` field before each file. */
function uploadForm(plan: object, files: Record<string, string>): FormData {
  const form = new FormData();
  form.append("plan", JSON.stringify(plan));
  for (const [path, text] of Object.entries(files)) {
    form.append("path", path);
    // The browser sends only the last name; the `path` field says where the file goes.
    form.append("file", new Blob([text]), path.split("/").at(-1));
  }
  return form;
}

async function upload(form: FormData) {
  const { body, contentType } = await formBody(form);
  return app.inject({
    method: "POST",
    url: `/v1/nests/${nest.id}/uploads`,
    headers: { "content-type": contentType },
    payload: body,
  });
}

describe("POST uploads/clashes", () => {
  test("lists the taken names, what has them, and the Keep both name", async () => {
    const response = await clashes({
      folder: "inbox/drop",
      items: [
        { name: "report.pdf", kind: "file" },
        { name: "photos", kind: "folder" },
        { name: "new.txt", kind: "file" },
      ],
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      clashes: [
        { name: "report.pdf", existing: "file", keepBothName: "report (2).pdf" },
        { name: "photos", existing: "folder", keepBothName: "photos (2)" },
      ],
    });
  });

  test("refuses `.git`, a bad body and an unknown Nest", async () => {
    const protectedName = await clashes({ folder: ".", items: [{ name: ".git", kind: "folder" }] });
    expect(protectedName.statusCode).toBe(400);
    expect(protectedName.json()).toMatchObject({ error: { code: "protected" } });
    expect((await clashes({ folder: "." })).statusCode).toBe(400);
    expect((await clashes({ folder: ".", items: [] }, "nope")).statusCode).toBe(404);
  });
});

describe("POST uploads", () => {
  test("saves files and folders with their structure", async () => {
    const response = await upload(
      uploadForm(
        { folder: "inbox/drop", folders: ["trip/empty"] },
        { "notes.txt": "notes", "trip/day1/beach.png": "beach" },
      ),
    );
    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      items: [
        { name: "trip", path: "inbox/drop/trip", outcome: "created" },
        { name: "notes.txt", path: "inbox/drop/notes.txt", outcome: "created" },
      ],
      changeId: expect.any(String),
      replaced: [],
    });
    expect(await read("inbox/drop/notes.txt")).toBe("notes");
    expect(await read("inbox/drop/trip/day1/beach.png")).toBe("beach");
    expect(await namesIn("inbox/drop/trip")).toEqual(["day1", "empty"]);
  });

  test("answers 409 with the clashes when a taken name has no choice, and writes nothing", async () => {
    const response = await upload(
      uploadForm({ folder: "inbox/drop" }, { "report.pdf": "new", "other.txt": "other" }),
    );
    expect(response.statusCode).toBe(409);
    expect(response.json<unknown>()).toEqual({
      error: {
        code: "upload-clash",
        message: "Unable to upload: “report.pdf” is already taken.",
        clashes: [{ name: "report.pdf", existing: "file", keepBothName: "report (2).pdf" }],
      },
    });
    expect(await namesIn("inbox/drop")).toEqual(["photos", "report.pdf"]);
  });

  test("keeps both for a taken name with no choice under the Duplicate names setting's Keep both", async () => {
    const set = await app.inject({
      method: "PATCH",
      url: "/v1/settings",
      payload: { set: { "files.duplicateNames": "keep-both" } },
    });
    expect(set.statusCode).toBe(200);
    const response = await upload(
      uploadForm({ folder: "inbox/drop" }, { "report.pdf": "new report", "other.txt": "other" }),
    );
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([
      { name: "report.pdf", path: "inbox/drop/report (2).pdf", outcome: "kept-both" },
      { name: "other.txt", path: "inbox/drop/other.txt", outcome: "created" },
    ]);
    expect(await read("inbox/drop/report.pdf")).toBe("old report");
    expect(await read("inbox/drop/report (2).pdf")).toBe("new report");
  });

  test("replaces a taken name with no choice under the Duplicate names setting's Replace", async () => {
    const set = await app.inject({
      method: "PATCH",
      url: "/v1/settings",
      payload: { set: { "files.duplicateNames": "replace" } },
    });
    expect(set.statusCode).toBe(200);
    const response = await upload(
      uploadForm({ folder: "inbox/drop" }, { "report.pdf": "new report", "other.txt": "other" }),
    );
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([
      { name: "report.pdf", path: "inbox/drop/report.pdf", outcome: "replaced" },
      { name: "other.txt", path: "inbox/drop/other.txt", outcome: "created" },
    ]);
    expect(await read("inbox/drop/report.pdf")).toBe("new report");
    expect(await namesIn("inbox/drop")).toEqual(["other.txt", "photos", "report.pdf"]);
  });

  test("follows each choice: Replace, Keep both and Cancel", async () => {
    const response = await upload(
      uploadForm(
        {
          folder: "inbox/drop",
          choices: { "report.pdf": "keep-both", photos: "replace", "skip.txt": "cancel" },
        },
        { "report.pdf": "new report", "photos/new.png": "new", "skip.txt": "skip" },
      ),
    );
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([
      { name: "report.pdf", path: "inbox/drop/report (2).pdf", outcome: "kept-both" },
      { name: "photos", path: "inbox/drop/photos", outcome: "replaced" },
      { name: "skip.txt", path: "inbox/drop/skip.txt", outcome: "cancelled" },
    ]);
    expect(await read("inbox/drop/report.pdf")).toBe("old report");
    expect(await read("inbox/drop/report (2).pdf")).toBe("new report");
    expect(await namesIn("inbox/drop/photos")).toEqual(["new.png"]);
    expect(await namesIn("inbox/drop")).toEqual(["photos", "report (2).pdf", "report.pdf"]);
  });

  test("merges a folder into a folder, and records what it replaced as the API's", async () => {
    const response = await upload(
      uploadForm(
        { folder: "inbox/drop", choices: { photos: "merge" } },
        { "photos/old.png": "newer", "photos/new.png": "new" },
      ),
    );
    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      items: [{ name: "photos", path: "inbox/drop/photos", outcome: "merged" }],
      changeId: expect.any(String),
      replaced: ["inbox/drop/photos/old.png"],
    });
    expect(await namesIn("inbox/drop/photos")).toEqual(["new.png", "old.png"]);
    expect(await read("inbox/drop/photos/old.png")).toBe("newer");
    const [name] = await namesIn(".nido/audit/uploads");
    expect(name).toBe(`${response.json<{ changeId: string }>().changeId}.json`);
    expect(JSON.parse(await read(`.nido/audit/uploads/${name}`))).toMatchObject({
      authority: "local-api",
      folder: "inbox/drop",
      outcome: "complete",
      replaced: [{ path: "inbox/drop/photos/old.png", kind: "file", size: 9, by: "merge" }],
    });
  });

  test("answers 400 to a body cut off before its end, and writes nothing", async () => {
    const { body, contentType } = await formBody(
      uploadForm({ folder: "inbox/drop" }, { "cut.txt": "x".repeat(10_000) }),
    );
    const response = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/uploads`,
      headers: { "content-type": contentType },
      payload: body.subarray(0, body.length - 200),
    });
    expect(response.json<unknown>()).toMatchObject({ error: { code: "invalid-upload" } });
    expect(response.statusCode).toBe(400);
    expect(await namesIn("inbox/drop")).toEqual(["photos", "report.pdf"]);
  });

  test("answers 400 to a body cut off inside its plan", async () => {
    const { body, contentType } = await formBody(
      uploadForm({ folder: "inbox/drop", choices: { "a.txt": "replace" } }, { "a.txt": "a" }),
    );
    const response = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/uploads`,
      headers: { "content-type": contentType },
      payload: body.subarray(0, body.indexOf("inbox/drop")),
    });
    expect(response.json<unknown>()).toMatchObject({ error: { code: "invalid-upload" } });
    expect(response.statusCode).toBe(400);
  });

  test("refuses Merge on a file with 400, and writes nothing", async () => {
    const response = await upload(
      uploadForm(
        { folder: "inbox/drop", choices: { "report.pdf": "merge" } },
        { "report.pdf": "x" },
      ),
    );
    expect(response.statusCode).toBe(400);
    expect(response.json<unknown>()).toMatchObject({ error: { code: "invalid-upload" } });
    expect(await read("inbox/drop/report.pdf")).toBe("old report");
  });

  test("refuses a path in `.git` with Core's message", async () => {
    const response = await upload(
      uploadForm({ folder: "inbox/drop" }, { "code/.git/HEAD": "ref" }),
    );
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: "protected",
        message: "Unable to write in “.git”: `inbox/drop/code/.git/HEAD`",
      },
    });
    expect(await namesIn("inbox/drop")).toEqual(["photos", "report.pdf"]);
  });

  test("refuses parts out of order, a bad plan, and a body that isn't multipart", async () => {
    const noPlan = new FormData();
    noPlan.append("path", "a.txt");
    noPlan.append("file", new Blob(["a"]), "a.txt");
    const noPath = new FormData();
    noPath.append("plan", JSON.stringify({ folder: "inbox/drop" }));
    noPath.append("file", new Blob(["a"]), "a.txt");
    const badPlan = new FormData();
    badPlan.append("plan", "{not json");
    for (const form of [noPlan, noPath, badPlan]) {
      const response = await upload(form);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "invalid-upload" } });
    }
    const json = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/uploads`,
      payload: { folder: "inbox/drop" },
    });
    expect(json.statusCode).toBeGreaterThanOrEqual(400);
    expect(json.statusCode).toBeLessThan(500);
    expect(await namesIn("inbox/drop")).toEqual(["photos", "report.pdf"]);
  });
});
