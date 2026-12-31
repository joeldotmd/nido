import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listUnfinishedUndos, loadRegisteredNests, undoChange } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { errorReply } from "./error-reply.js";
import { NestQueue } from "./nest-queue.js";
import { registerTrashRoutes } from "./trash-routes.js";

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-trash-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  homePath = home.homePath;
  await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "pass");
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

/** The trash routes alone, with a `forget` that counts its calls. */
async function routesCountingForgets(moves?: NestQueue): Promise<{
  routes: FastifyInstance;
  forgets: () => number;
}> {
  let forgets = 0;
  const routes = createBareRoutesApp();
  routes.setErrorHandler((error, _request, reply) => {
    const { status, body } = errorReply(error);
    return reply.code(status).send(body);
  });
  await loadRegisteredNests(homePath);
  await registerTrashRoutes(routes, {
    homePath,
    idMaps: { forget: () => void (forgets += 1) },
    moves,
  });
  return { routes, forgets: () => forgets };
}

const trash = (payload: object, nestId = nest.id) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/trash`, payload });
const list = (nestId = nest.id) => app.inject({ method: "GET", url: `/v1/nests/${nestId}/trash` });

describe("POST trash", () => {
  test("moves the item to the trash and answers its entry", async () => {
    const response = await trash({ path: "inbox/boarding-pass.pdf" });

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      status: "trashed",
      nestId: nest.id,
      entry: expect.objectContaining({
        schema: "nido.trash-entry.v1",
        path: "inbox/boarding-pass.pdf",
        name: "boarding-pass.pdf",
        kind: "file",
        authority: "local-api",
        size: 4,
      }),
    });
    expect(await readdir(join(nest.path, "inbox"))).not.toContain("boarding-pass.pdf");
  });

  test("answers 404 not-found for a missing item", async () => {
    const response = await trash({ path: "inbox/gone.pdf" });

    expect(response.statusCode).toBe(404);
    expect(response.json<unknown>()).toEqual({
      error: {
        code: "not-found",
        message: "Unable to move `inbox/gone.pdf` to trash: it was moved or deleted.",
        refusal: { action: "trash", path: "inbox/gone.pdf" },
      },
    });
  });

  test("answers 403 protected for a path in `.nido`", async () => {
    const response = await trash({ path: ".nido/catalog" });

    expect(response.statusCode).toBe(403);
    expect(response.json<{ error: { code: string } }>().error.code).toBe("protected");
  });

  test("answers 400 outside-root for a path outside the Nest or through a symlink", async () => {
    await mkdir(join(dir, "outside"));
    await writeFile(join(dir, "outside/file.txt"), "outside");
    await symlink(join(dir, "outside"), join(nest.path, "linked"), "dir");

    for (const [path, words, reason] of [
      ["../outside/file.txt", "it's outside this Nest", "outside-nest"],
      ["linked/file.txt", "a folder in the path is a symbolic link", "symlink"],
    ]) {
      const response = await trash({ path });
      expect(response.statusCode).toBe(400);
      expect(response.json<{ error: unknown }>().error).toEqual({
        code: "outside-root",
        message: `Unable to move \`${path}\` to trash: ${words}.`,
        refusal: { action: "trash", path, reason },
      });
    }
    expect(await readdir(join(dir, "outside"))).toEqual(["file.txt"]);
  });

  test("answers 400 for a body with another property", async () => {
    const response = await trash({ path: "inbox/boarding-pass.pdf", force: true });

    expect(response.statusCode).toBe(400);
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("answers an unknown Nest as the other routes do", async () => {
    const response = await trash({ path: "inbox/boarding-pass.pdf" }, "no-such-nest");

    expect(response.statusCode).toBe(404);
    expect(response.json<unknown>()).toEqual({ error: { code: "nest-not-found" } });
  });
});

const DAY = 24 * 60 * 60 * 1000;
const plus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
const setRetention = (retention: unknown) =>
  app.inject({
    method: "PATCH",
    url: "/v1/settings",
    payload: { set: { "trash.retention": retention } },
  });
const trashedAt = async (path: string) =>
  (await trash({ path })).json<{ entry: { id: string; trashedAt: string } }>().entry;

describe("GET trash", () => {
  test("answers the list, the time in trash and when each entry expires", async () => {
    expect((await list()).json<unknown>()).toEqual({
      nestId: nest.id,
      retention: "30-days",
      entries: [],
    });
    const entry = await trashedAt("inbox/boarding-pass.pdf");

    const response = await list();

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      nestId: nest.id,
      retention: "30-days",
      entries: [
        expect.objectContaining({
          name: "boarding-pass.pdf",
          path: "inbox/boarding-pass.pdf",
          damaged: false,
          expiresAt: plus(entry.trashedAt, 30 * DAY),
        }),
      ],
    });
  });

  test("with `show`, answers what that list's Trash shows", async () => {
    await trash({ path: "inbox/boarding-pass.pdf" });
    await trash({ path: "areas/health" });
    await trash({ path: "projects/general-project" });
    const names = async (show: string) =>
      (await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/trash?show=${show}` }))
        .json<{ entries: { name: string }[] }>()
        .entries.map((entry) => entry.name)
        .sort();

    expect(await names("all")).toEqual(["boarding-pass.pdf", "general-project", "health"]);
    expect(await names("pages")).toEqual(["general-project", "health"]);
    expect(await names("projects")).toEqual(["general-project"]);
  });

  test("answers 400 for a `show` that isn't a list", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/trash?show=explorer`,
    });
    expect(response.statusCode).toBe(400);
  });

  test("follows the setting in force: a custom time, and nulls with Never", async () => {
    const entry = await trashedAt("inbox/boarding-pass.pdf");

    expect((await setRetention({ amount: 12, unit: "hours" })).statusCode).toBe(200);
    expect((await list()).json<unknown>()).toMatchObject({
      retention: { amount: 12, unit: "hours" },
      entries: [{ expiresAt: plus(entry.trashedAt, 12 * 60 * 60 * 1000) }],
    });

    await setRetention("never");
    expect((await list()).json<unknown>()).toMatchObject({
      retention: "never",
      entries: [{ expiresAt: null }],
    });
  });

  test("answers an unknown Nest as the other routes do", async () => {
    expect((await list("no-such-nest")).statusCode).toBe(404);
  });
});

describe("GET trash item", () => {
  const readItem = (entryId: string, nestId = nest.id) =>
    app.inject({ method: "GET", url: `/v1/nests/${nestId}/trash/${entryId}/item` });

  test("answers the item as the read does, with `trash` set", async () => {
    const entry = await trashedAt("inbox/boarding-pass.pdf");

    const response = await readItem(entry.id);

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toMatchObject({
      kind: "file",
      node: { path: "inbox/boarding-pass.pdf", name: "boarding-pass.pdf" },
      trash: {
        entryId: entry.id,
        path: "inbox/boarding-pass.pdf",
        expiresAt: plus(entry.trashedAt, 30 * DAY),
      },
    });

    await setRetention("never");
    expect((await readItem(entry.id)).json<unknown>()).toMatchObject({
      trash: { entryId: entry.id, expiresAt: null },
    });
  });

  test("the read by path fills `trash.expiresAt` for a trashed item", async () => {
    const entry = await trashedAt("inbox/boarding-pass.pdf");

    const response = await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/content/read?path=inbox/boarding-pass.pdf`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toMatchObject({
      trash: { entryId: entry.id, expiresAt: plus(entry.trashedAt, 30 * DAY) },
    });
  });

  test("answers 404 not-in-trash for an unknown entry, and 400 for an ID that isn't a UUIDv7", async () => {
    const unknown = await readItem("019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f60");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json<unknown>()).toEqual({
      error: { code: "not-in-trash", message: "Unable to read the item: not found in trash" },
    });
    expect((await readItem("not-an-id")).statusCode).toBe(400);
  });
});

describe("POST trash restore", () => {
  const restore = (entryId: string, payload?: object) =>
    app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/trash/${entryId}/restore`,
      payload,
    });
  const trashed = async (path: string) =>
    (await trash({ path })).json<{ entry: { id: string } }>().entry.id;

  test("puts the item back and answers where it is", async () => {
    const entryId = await trashed("inbox/boarding-pass.pdf");

    const response = await restore(entryId);

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      status: "restored",
      nestId: nest.id,
      entryId,
      path: "inbox/boarding-pass.pdf",
      beside: false,
      replaced: null,
      changeId: expect.any(String),
    });
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("answers 404 not-in-trash for an entry that isn't there", async () => {
    const response = await restore("019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f70");

    expect(response.statusCode).toBe(404);
    expect(response.json<unknown>()).toEqual({
      error: {
        code: "not-in-trash",
        message: "Unable to restore the item: not found in trash",
        refusal: { action: "restore", path: null },
      },
    });
  });

  test("answers 409 name-taken for a taken name, and 200 with a choice", async () => {
    const entryId = await trashed("inbox/boarding-pass.pdf");
    await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "another pass");

    const taken = await restore(entryId);
    expect(taken.statusCode).toBe(409);
    expect(taken.json<{ error: { code: string } }>().error.code).toBe("name-taken");

    const response = await restore(entryId, { ifTaken: "keep-both" });
    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toMatchObject({
      path: "inbox/boarding-pass (restored).pdf",
      beside: true,
    });
  });

  test("follows the Duplicate names setting for a taken name and no choice", async () => {
    const entryId = await trashed("inbox/boarding-pass.pdf");
    await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "another pass");
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/v1/settings",
          payload: { set: { "files.duplicateNames": "keep-both" } },
        })
      ).statusCode,
    ).toBe(200);

    const response = await restore(entryId);
    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toMatchObject({
      path: "inbox/boarding-pass (restored).pdf",
      beside: true,
    });
    expect(await readFile(join(nest.path, "inbox/boarding-pass.pdf"), "utf8")).toBe("another pass");
  });

  test("under the Duplicate names setting's Replace, sends the item in its place to trash", async () => {
    const entryId = await trashed("inbox/boarding-pass.pdf");
    await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "another pass");
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/v1/settings",
          payload: { set: { "files.duplicateNames": "replace" } },
        })
      ).statusCode,
    ).toBe(200);

    const response = await restore(entryId);
    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toMatchObject({
      path: "inbox/boarding-pass.pdf",
      beside: false,
      replaced: { path: "inbox/boarding-pass.pdf", kind: "file" },
    });
    expect(await readFile(join(nest.path, "inbox/boarding-pass.pdf"), "utf8")).not.toBe(
      "another pass",
    );
  });

  test("answers 400 for another property, an unknown choice, or an ID that isn't one", async () => {
    const entryId = await trashed("inbox/boarding-pass.pdf");

    expect((await restore(entryId, { ifTaken: "keep-both", force: true })).statusCode).toBe(400);
    expect((await restore(entryId, { ifTaken: "merge" })).statusCode).toBe(400);
    expect((await restore("not-an-id")).statusCode).toBe(400);
    expect(await readdir(join(nest.path, "inbox"))).not.toContain("boarding-pass.pdf");
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "forgets the kept IDs when the restore fails after Replace moved the other item to trash",
    async () => {
      const entryId = await trashed("inbox/boarding-pass.pdf");
      await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "another pass");
      // The item can't leave its entry, so the rename after Replace fails.
      const itemFolder = join(nest.path, ".nido/trash", entryId, "item");
      await chmod(itemFolder, 0o555);
      const { routes, forgets } = await routesCountingForgets();

      try {
        const response = await routes.inject({
          method: "POST",
          url: `/v1/nests/${nest.id}/trash/${entryId}/restore`,
          payload: { ifTaken: "replace" },
        });

        expect(response.statusCode).toBe(403);
        // The other item left the Nest for trash before the failure.
        expect(await readdir(join(nest.path, "inbox"))).not.toContain("boarding-pass.pdf");
        expect(forgets()).toBe(1);
      } finally {
        await chmod(itemFolder, 0o755);
        await routes.close();
      }
    },
  );
});

const deleteItemRoute = (payload: object, nestId = nest.id) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/items/delete`, payload });
const deleteEntry = (entryId: string, payload?: object) =>
  app.inject({ method: "DELETE", url: `/v1/nests/${nest.id}/trash/${entryId}`, payload });
const emptyTrashRoute = (payload?: object, nestId = nest.id) =>
  app.inject({ method: "DELETE", url: `/v1/nests/${nestId}/trash`, payload });
const trashedId = async (path = "inbox/boarding-pass.pdf") =>
  (await trash({ path })).json<{ entry: { id: string } }>().entry.id;
const notConfirmed = (words: string, action = "delete") => ({
  error: {
    code: "not-confirmed",
    message: `Unable to ${words}: confirmation is required.`,
    refusal: { action, path: null },
  },
});
const UNKNOWN_ENTRY = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f70";

describe("POST items delete", () => {
  test("deletes the item for good and answers what went", async () => {
    const response = await deleteItemRoute({ path: "inbox/boarding-pass.pdf", confirmed: true });

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      status: "deleted",
      nestId: nest.id,
      path: "inbox/boarding-pass.pdf",
      kind: "file",
      items: null,
    });
    expect(await readdir(join(nest.path, "inbox"))).not.toContain("boarding-pass.pdf");
    expect((await list()).json<{ entries: unknown[] }>().entries).toEqual([]);
  });

  test("answers 400 not-confirmed without `confirmed: true`, deleting nothing", async () => {
    for (const payload of [
      { path: "inbox/boarding-pass.pdf" },
      { path: "inbox/boarding-pass.pdf", confirmed: false },
    ]) {
      const response = await deleteItemRoute(payload);
      expect(response.statusCode).toBe(400);
      expect(response.json<unknown>()).toEqual(notConfirmed("delete the item"));
    }
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("answers 404 not-found for a missing item", async () => {
    const response = await deleteItemRoute({ path: "inbox/gone.pdf", confirmed: true });
    expect(response.statusCode).toBe(404);
    expect(response.json<{ error: { code: string } }>().error.code).toBe("not-found");
  });

  test("answers 400 for another property or a `confirmed` that isn't a boolean", async () => {
    for (const payload of [
      { path: "inbox/boarding-pass.pdf", confirmed: true, force: true },
      { path: "inbox/boarding-pass.pdf", confirmed: "yes" },
    ]) {
      const response = await deleteItemRoute(payload);
      expect(response.statusCode).toBe(400);
      expect(response.json<{ error: { code: string } }>().error.code).toBe("invalid-request");
    }
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("answers an unknown Nest as the other routes do", async () => {
    const response = await deleteItemRoute({ path: "inbox", confirmed: true }, "unknown-nest");
    expect(response.statusCode).toBe(404);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "forgets the kept IDs when the delete stops part of the way",
    async () => {
      const folder = join(nest.path, "inbox/scratch-stack");
      // One entry in each folder, so the order a folder is listed in doesn't matter: `a.txt`
      // goes, then `inner` can't leave the read-only `locked`, and the delete stops there.
      await mkdir(join(folder, "locked/inner"), { recursive: true });
      await writeFile(join(folder, "locked/inner/a.txt"), "a");
      await chmod(join(folder, "locked"), 0o555);
      const { routes, forgets } = await routesCountingForgets();

      try {
        const response = await routes.inject({
          method: "POST",
          url: `/v1/nests/${nest.id}/items/delete`,
          payload: { path: "inbox/scratch-stack", confirmed: true },
        });

        expect(response.statusCode).toBe(403);
        expect(await readdir(join(folder, "locked"))).toEqual(["inner"]);
        expect(await readdir(join(folder, "locked/inner"))).toEqual([]);
        expect(forgets()).toBe(1);
      } finally {
        await chmod(join(folder, "locked"), 0o755);
        await routes.close();
      }
    },
  );
});

describe("GET delete previews", () => {
  const itemPreview = (path: string, nestId = nest.id) =>
    app.inject({
      method: "GET",
      url: `/v1/nests/${nestId}/items/delete-preview?path=${encodeURIComponent(path)}`,
    });
  const entryPreview = (entryId: string) =>
    app.inject({ method: "GET", url: `/v1/nests/${nest.id}/trash/${entryId}/delete-preview` });

  test("answers what the question needs for an item and a folder, deleting nothing", async () => {
    await mkdir(join(nest.path, "inbox/receipts/2026"), { recursive: true });
    await writeFile(join(nest.path, "inbox/receipts/2026/march.pdf"), "march");

    const file = await itemPreview("inbox/boarding-pass.pdf");
    const folder = await itemPreview("inbox/receipts");

    expect(file.statusCode).toBe(200);
    expect(file.json<unknown>()).toEqual({
      nestId: nest.id,
      path: "inbox/boarding-pass.pdf",
      name: "boarding-pass.pdf",
      kind: "file",
      items: null,
      versionHistory: null,
    });
    expect(folder.json<unknown>()).toMatchObject({ kind: "container", items: 2 });
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("answers a trash entry by its ID, and 404 not-in-trash for one that isn't there", async () => {
    const entryId = await trashedId();

    const response = await entryPreview(entryId);

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      nestId: nest.id,
      path: "inbox/boarding-pass.pdf",
      name: "boarding-pass.pdf",
      kind: "file",
      items: null,
      versionHistory: null,
    });
    expect((await list()).json<{ entries: unknown[] }>().entries).toHaveLength(1);
    const missing = await entryPreview(UNKNOWN_ENTRY);
    expect(missing.statusCode).toBe(404);
    expect(missing.json<{ error: { code: string } }>().error.code).toBe("not-in-trash");
  });

  test("answers 404 not-found for a missing item, and an unknown Nest as the other routes do", async () => {
    const missing = await itemPreview("inbox/gone.pdf");
    expect(missing.statusCode).toBe(404);
    expect(missing.json<{ error: { code: string } }>().error.code).toBe("not-found");
    expect((await itemPreview("inbox", "unknown-nest")).statusCode).toBe(404);
  });
});

describe("DELETE trash entry", () => {
  test("reads the JSON body, deletes the entry, and answers its path", async () => {
    const entryId = await trashedId();

    const response = await deleteEntry(entryId, { confirmed: true });

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      status: "deleted",
      nestId: nest.id,
      entryId,
      path: "inbox/boarding-pass.pdf",
    });
    expect((await list()).json<{ entries: unknown[] }>().entries).toEqual([]);
  });

  test("answers 400 not-confirmed with no body or without `confirmed: true`, deleting nothing", async () => {
    const entryId = await trashedId();
    for (const payload of [undefined, {}, { confirmed: false }]) {
      const response = await deleteEntry(entryId, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json<unknown>()).toEqual(notConfirmed("delete the item"));
    }
    expect((await list()).json<{ entries: unknown[] }>().entries).toHaveLength(1);
  });

  test("answers 404 not-in-trash for an entry that isn't there", async () => {
    const response = await deleteEntry(UNKNOWN_ENTRY, { confirmed: true });
    expect(response.statusCode).toBe(404);
    expect(response.json<unknown>()).toEqual({
      error: {
        code: "not-in-trash",
        message: "Unable to delete the item: not found in trash",
        refusal: { action: "delete", path: null },
      },
    });
  });

  test("answers 400 for another property or an ID that isn't one", async () => {
    const entryId = await trashedId();
    expect((await deleteEntry(entryId, { confirmed: true, force: true })).statusCode).toBe(400);
    expect((await deleteEntry("not-an-id", { confirmed: true })).statusCode).toBe(400);
    expect((await list()).json<{ entries: unknown[] }>().entries).toHaveLength(1);
  });
});

describe("DELETE trash", () => {
  test("empties the trash and answers how many went", async () => {
    await writeFile(join(nest.path, "inbox/second.pdf"), "second");
    const entryIds = [await trashedId(), await trashedId("inbox/second.pdf")];

    const response = await emptyTrashRoute({ confirmed: true, entryIds });

    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({ status: "emptied", nestId: nest.id, deleted: 2 });
    expect((await list()).json<{ entries: unknown[] }>().entries).toEqual([]);
  });

  test("keeps an entry the question didn't count, such as one trashed while it was open", async () => {
    const counted = await trashedId();
    const later = await trashedId("projects/general-project");

    const response = await emptyTrashRoute({ confirmed: true, entryIds: [counted] });

    expect(response.json<unknown>()).toEqual({ status: "emptied", nestId: nest.id, deleted: 1 });
    expect(
      (await list()).json<{ entries: { id: string }[] }>().entries.map((entry) => entry.id),
    ).toEqual([later]);
  });

  test("with `show`, empties only what that list's Trash shows", async () => {
    const entryIds = [await trashedId(), await trashedId("projects/general-project")];

    const response = await app.inject({
      method: "DELETE",
      url: `/v1/nests/${nest.id}/trash?show=projects`,
      payload: { confirmed: true, entryIds },
    });

    expect(response.json<unknown>()).toEqual({ status: "emptied", nestId: nest.id, deleted: 1 });
    expect(
      (await list()).json<{ entries: { name: string }[] }>().entries.map((entry) => entry.name),
    ).toEqual(["boarding-pass.pdf"]);
  });

  test("answers `deleted: 0` for an empty trash", async () => {
    const response = await emptyTrashRoute({ confirmed: true, entryIds: [] });
    expect(response.json<unknown>()).toEqual({ status: "emptied", nestId: nest.id, deleted: 0 });
  });

  test("answers 400 not-confirmed with no body or without `confirmed: true`, deleting nothing", async () => {
    await trashedId();
    for (const payload of [undefined, { confirmed: false }]) {
      const response = await emptyTrashRoute(payload);
      expect(response.statusCode).toBe(400);
      expect(response.json<unknown>()).toEqual(notConfirmed("empty trash", "empty"));
    }
    expect((await list()).json<{ entries: unknown[] }>().entries).toHaveLength(1);
  });

  test("answers 409 trash-damaged for a trash folder that's a file", async () => {
    await writeFile(join(nest.path, ".nido/trash"), "not a folder");
    const response = await emptyTrashRoute({ confirmed: true, entryIds: [] });
    expect(response.statusCode).toBe(409);
    expect(response.json<{ error: { code: string } }>().error.code).toBe("trash-damaged");
  });

  test("answers 400 for another property, and an unknown Nest as the other routes do", async () => {
    expect((await emptyTrashRoute({ confirmed: true, entryIds: [], all: true })).statusCode).toBe(
      400,
    );
    expect(
      (await emptyTrashRoute({ confirmed: true, entryIds: [] }, "unknown-nest")).statusCode,
    ).toBe(404);
  });

  test("answers 400 for a yes without the entry IDs, deleting nothing", async () => {
    await trashedId();
    for (const payload of [{ confirmed: true }, { confirmed: true, entryIds: { all: true } }]) {
      expect((await emptyTrashRoute(payload)).statusCode).toBe(400);
    }
    expect((await list()).json<{ entries: unknown[] }>().entries).toHaveLength(1);
  });
});

describe("deleting from the trash during a move", () => {
  /** Count requests for exclusive turns so tests can tell when a deletion joins the queue. */
  class CountedQueue extends NestQueue {
    asked = 0;
    override run<T>(...args: Parameters<typeof NestQueue.prototype.run<T>>): Promise<T> {
      this.asked += 1;
      return super.run(...args);
    }
  }

  async function behindMove() {
    const moves = new CountedQueue();
    const { routes } = await routesCountingForgets(moves);
    let endMove = () => {};
    const move = moves.run(nest.id, () => new Promise<void>((done) => (endMove = done)), []);
    /** Return once the deletion is queued. The response waits for the move to finish. */
    const send = async (url: string, payload: object) => {
      const { asked } = moves;
      const response = routes.inject({
        method: "DELETE",
        url: `/v1/nests/${nest.id}/trash${url}`,
        payload,
      });
      void response.then(() => undefined);
      while (moves.asked === asked) await Bun.sleep(5);
      return { response };
    };
    const end = async () => {
      endMove();
      await move;
    };
    return { moves, routes, send, end };
  }

  const inTrash = async () => (await list()).json<{ entries: unknown[] }>().entries.length;

  test("waits for the move to finish before deleting an entry", async () => {
    const entryId = await trashedId();
    const { routes, send, end } = await behindMove();
    const { response } = await send(`/${entryId}`, { confirmed: true });
    await Bun.sleep(50);
    expect(await inTrash()).toBe(1);
    await end();
    expect((await response).statusCode).toBe(200);
    expect(await inTrash()).toBe(0);
    await routes.close();
  });

  test("lets a save run between removals when emptying the trash", async () => {
    await writeFile(join(nest.path, "inbox/second.pdf"), "second");
    const entryIds = [await trashedId(), await trashedId("inbox/second.pdf")];
    const { moves, routes, send, end } = await behindMove();
    const { response } = await send("", { confirmed: true, entryIds });
    const leftDuringSave = moves.share(nest.id, inTrash);
    await Bun.sleep(50);
    expect(await inTrash()).toBe(2);
    await end();
    expect(await leftDuringSave).toBe(1);
    expect((await response).json<unknown>()).toMatchObject({ deleted: 2 });
    await routes.close();
  });

  test("waits for the move to finish before completing an undo that needs the trashed page", async () => {
    const at = (path: string) => join(nest.path, path);
    const pages = { trip: "One\n\n# Hotel\n", lisbon: "Plan\n", links: "[h](trip.md#hotel)\n" };
    for (const [name, text] of Object.entries(pages)) await writeFile(at(`${name}.md`), text);
    const document = `/v1/nests/${nest.id}/items/document`;
    const { revision } = (
      await app.inject({ method: "GET", url: document, query: { path: "trip.md" } })
    ).json<{ revision: string }>();
    const blocks = { parent: null, from: 1, to: 2 };
    const { changeId } = (
      await app.inject({
        method: "POST",
        url: `${document}/move-blocks`,
        payload: { path: "trip.md", revision, blocks, target: "lisbon.md" },
      })
    ).json<{ changeId: string }>();
    // Interrupt the undo after it restores the heading on the source page.
    const [lisbon, links] = [
      await readFile(at("lisbon.md"), "utf8"),
      await readFile(at("links.md"), "utf8"),
    ];
    let reads = 0;
    const now = () => {
      reads += 1;
      if (reads === 3) throw new Error("No clock");
      return new Date();
    };
    const stopped = undoChange(nest.path, changeId, { authority: "local-api", now });
    expect(await stopped.catch((error: unknown) => error)).toMatchObject({ code: "incomplete" });
    await writeFile(at("lisbon.md"), lisbon);
    await writeFile(at("links.md"), links);
    const entryId = await trashedId("links.md");

    const { routes, send, end } = await behindMove();
    const { response } = await send(`/${entryId}`, { confirmed: true });
    await Bun.sleep(50);
    expect(await readFile(at("lisbon.md"), "utf8")).toContain("# Hotel");
    await end();
    expect((await response).statusCode).toBe(200);
    expect(await readFile(at("lisbon.md"), "utf8")).toBe("Plan\n");
    expect(await readFile(at("trip.md"), "utf8")).toBe("One\n\n# Hotel\n");
    expect((await listUnfinishedUndos(nest.path)).undos).toEqual([]);
    await routes.close();
  });
});
