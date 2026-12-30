import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateSettings } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

let dir = "";
let nest: SampleNest;
let app: FastifyInstance;
let homePath = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-create-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  homePath = home.homePath;
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const create = (body: object, nestId = nest.id) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/items/create`, payload: body });

describe("POST /v1/nests/:nestId/items/create", () => {
  test("makes an Untitled Page, then another, each named from the title", async () => {
    const first = await create({ kind: "page", folder: "." });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ path: "untitled" });
    expect(await readFile(join(nest.path, "untitled/page.md"), "utf8")).toContain(
      "title: Untitled",
    );
    expect((await create({ kind: "page", folder: "." })).json()).toMatchObject({
      path: "untitled-2",
    });
  });

  test("names a new Page's and Project's folder with the name settings", async () => {
    await updateSettings(homePath, {
      set: { "pages.nameSeparator": "underscore", "pages.nameCase": "keep" },
    });
    expect((await create({ kind: "page", folder: ".", name: "Trip Plan" })).json()).toMatchObject({
      path: "Trip_Plan",
    });
    expect(
      (await create({ kind: "project", folder: ".", name: "Garden Plan" })).json(),
    ).toMatchObject({ path: "Garden_Plan" });
  });

  test("makes a Collection, which opens as one", async () => {
    const made = await create({ kind: "collection", folder: "." });
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ path: "untitled" });
    const view = await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/items/collection?path=untitled&today=2027-01-04`,
    });
    expect(view.json()).toMatchObject({ view: { name: "Table", layout: "table" } });
    expect(
      (await create({ kind: "collection", folder: ".", template: "general" })).statusCode,
    ).toBe(400);
  });

  test("makes a folder and a file", async () => {
    expect((await create({ kind: "folder", folder: ".", name: "photos" })).json()).toMatchObject({
      path: "photos",
    });
    expect((await stat(join(nest.path, "photos"))).isDirectory()).toBe(true);
    const file = await create({ kind: "file", folder: "photos", name: "a.txt" });
    expect(file.json()).toMatchObject({ path: "photos/a.txt" });
    expect(await readFile(join(nest.path, "photos/a.txt"), "utf8")).toBe("");
  });

  test("answers why it refuses", async () => {
    await create({ kind: "folder", folder: ".", name: "photos" });
    const taken = await create({ kind: "folder", folder: ".", name: "photos" });
    expect(taken.statusCode).toBe(409);
    expect(taken.json()).toMatchObject({ error: { code: "name-taken", existing: "folder" } });
    const bad = await create({ kind: "file", folder: ".", name: "a/b" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ error: { code: "invalid-name" } });
    const gone = await create({ kind: "file", folder: "gone", name: "a" });
    expect(gone.json()).toMatchObject({ error: { code: "folder-not-found" } });
    const nido = await create({ kind: "folder", folder: ".", name: ".nido" });
    expect(nido.statusCode).toBe(403);
    expect((await create({ kind: "thing", folder: "." })).statusCode).toBe(400);
    expect((await create({ kind: "page", folder: "." }, "missing")).statusCode).toBe(404);
  });

  test.each(["general", "software", "research", "lightweight"])(
    "makes a Project from the %s template",
    async (template) => {
      const reply = await create({ kind: "project", folder: ".", name: "Trip", template });
      expect(reply.statusCode).toBe(201);
      expect(reply.json()).toMatchObject({ path: "trip" });
      const page = await readFile(join(nest.path, "trip/page.md"), "utf8");
      expect(page).toContain("role: project");
    },
  );

  test("makes a General Project inside a Page", async () => {
    const page = (await create({ kind: "page", folder: ".", name: "Plans" })).json();
    const reply = await create({ kind: "project", folder: page.path, name: "Trip" });
    expect(reply.statusCode).toBe(201);
    expect(reply.json()).toMatchObject({ path: "plans/trip" });
    expect(await readdir(join(nest.path, "plans/trip"))).toContain("planning");
  });

  test("answers why it refuses a Project", async () => {
    const unnamed = await create({ kind: "project", folder: "." });
    expect(unnamed.statusCode).toBe(400);
    expect(unnamed.json()).toMatchObject({
      error: { code: "invalid-name", message: "Unable to create: enter a name" },
    });
    await create({ kind: "project", folder: ".", name: "Garden Plan" });
    const again = await create({ kind: "project", folder: ".", name: "Garden Plan" });
    expect(again.statusCode).toBe(201);
    expect(again.json()).toMatchObject({ path: "garden-plan-2" });
    const empty = await create({ kind: "project", folder: ".", name: "..." });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toMatchObject({
      error: {
        code: "invalid-name",
        message: "Unable to create `...`: the folder name would be empty",
      },
    });
    const gone = await create({ kind: "project", folder: "gone", name: "Trip" });
    expect(gone.statusCode).toBe(400);
    expect(gone.json()).toMatchObject({
      error: {
        code: "folder-not-found",
        message: "Unable to create: the folder `gone` doesn't exist",
      },
    });
    const bad = await create({ kind: "project", folder: ".", name: "a/b" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({
      error: { code: "invalid-name", message: "Unable to create `a/b`: not a valid name" },
    });
    // A template Nido doesn't have, or a template on anything but a Project.
    for (const body of [
      { kind: "project", folder: ".", name: "Other", template: "kanban" },
      { kind: "page", folder: ".", template: "general" },
      { kind: "folder", folder: ".", name: "photos", template: "general" },
    ]) {
      const reply = await create(body);
      expect(reply.statusCode).toBe(400);
      expect(reply.json()).toMatchObject({ error: { code: "invalid-request" } });
    }
    expect(await stat(join(nest.path, "other")).catch(() => null)).toBeNull();
    expect(await stat(join(nest.path, "photos")).catch(() => null)).toBeNull();
  });

  test("answers 400 for a folder outside the Nest, past a symlink or under a file", async () => {
    await mkdir(join(dir, "elsewhere/sub"), { recursive: true });
    await symlink(join(dir, "elsewhere"), join(nest.path, "linked"), "dir");
    await writeFile(join(nest.path, "a.txt"), "");
    for (const folder of ["..", "../elsewhere", "linked", "linked/sub", "a.txt/b"]) {
      const reply = await create({ kind: "file", folder, name: "n.txt" });
      expect(reply.statusCode).toBe(400);
      expect(reply.json()).toMatchObject({
        error: {
          code: "folder-not-found",
          message: `Unable to create: the folder \`${folder}\` doesn't exist`,
        },
      });
    }
    expect(await stat(join(dir, "elsewhere/n.txt")).catch(() => null)).toBeNull();
    expect(await stat(join(dir, "elsewhere/sub/n.txt")).catch(() => null)).toBeNull();
  });

  // Windows has no read-only folders like this, and root can write anywhere.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "answers 403 with why in a folder that can't be written to",
    async () => {
      await mkdir(join(nest.path, "locked"));
      await chmod(join(nest.path, "locked"), 0o555);
      try {
        for (const [body, name] of [
          [{ kind: "file", folder: "locked", name: "n.txt" }, "n.txt"],
          [{ kind: "folder", folder: "locked", name: "sub" }, "sub"],
          [{ kind: "page", folder: "locked" }, "Untitled"],
          [{ kind: "project", folder: "locked", name: "Trip" }, "Trip"],
        ] as const) {
          const reply = await create(body);
          expect(reply.statusCode).toBe(403);
          expect(reply.json()).toMatchObject({
            error: {
              code: "not-permitted",
              message: `Unable to create \`${name}\`: you don't have the necessary permissions`,
            },
          });
        }
      } finally {
        await chmod(join(nest.path, "locked"), 0o755);
      }
    },
  );
});
