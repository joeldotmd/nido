import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createId } from "@nido/core";
import type { MovePreview } from "@nido/core/move-review";
import type { FastifyInstance } from "fastify";
import { createApiApp } from "./app.js";

let home = "";
let nest = "";
let nestId = "";
let app: FastifyInstance;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "nido-nest-queue-"));
  nest = join(home, "nests", "one");
  nestId = createId();
  await mkdir(join(home, ".nido"), { recursive: true });
  await mkdir(join(nest, ".nido"), { recursive: true });
  await mkdir(join(nest, "folder"));
  await writeFile(join(nest, "plan.md"), "one\n\ntwo\n");
  const nests = [{ id: nestId, slug: "one", path: "nests/one" }];
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests }));
  app = await createApiApp({ homePath: home });
});

afterEach(async () => {
  await app.close();
  await chmod(join(nest, ".nido"), 0o755).catch(() => undefined);
  await rm(home, { recursive: true, force: true });
});

const post = (path: string, payload: object) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}${path}`, payload });

describe("changes from other programs", () => {
  test("a move waits for a change in another process, then runs", async () => {
    const script = `
      const { takeNestTurn } = await import(${JSON.stringify(import.meta.resolve("@nido/core"))});
      const held = await takeNestTurn(process.argv[1], { kind: "alone" }, { what: "change" });
      console.log("held");
      for await (const _ of process.stdin) {}
      await held.release();
    `;
    const child = Bun.spawn([process.execPath, "-e", script, nest], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    try {
      const { value } = await child.stdout.getReader().read();
      expect(new TextDecoder().decode(value)).toContain("held");

      const { id } = (await post("/moves", { from: "plan.md", to: "folder/plan.md" })).json<{
        id: string;
      }>();
      const state = async () =>
        (
          await app.inject({ method: "GET", url: `/v1/nests/${nestId}/moves/${id}` })
        ).json<MovePreview>().state;
      while ((await state()) === "planning") await Bun.sleep(10);
      await post(`/moves/${id}/run`, { confirmed: true });
      await Bun.sleep(400);
      expect(await state()).toBe("running");
      expect(existsSync(join(nest, "plan.md"))).toBe(true);

      await child.stdin.end();
      while ((await state()) === "running") await Bun.sleep(10);
      expect(await state()).toBe("complete");
      expect(existsSync(join(nest, "folder", "plan.md"))).toBe(true);
    } finally {
      child.kill();
      await child.exited;
    }
  }, 30_000);

  /** Close the child process's stdin to release its turn. */
  async function holdInChild(turn: object) {
    const script = `
      const { takeNestTurn } = await import(${JSON.stringify(import.meta.resolve("@nido/core"))});
      const held = await takeNestTurn(process.argv[1], JSON.parse(process.argv[2]), { what: "save" });
      console.log("held");
      for await (const _ of process.stdin) {}
      await held.release();
    `;
    const child = Bun.spawn([process.execPath, "-e", script, nest, JSON.stringify(turn)], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    const { value } = await child.stdout.getReader().read();
    expect(new TextDecoder().decode(value)).toContain("held");
    return child;
  }

  test("an item followed to its new path waits for an upload there in another process", async () => {
    await mkdir(join(nest, "shelf", "box"), { recursive: true });
    await writeFile(join(nest, "shelf", "box", "x.txt"), "x");
    const listed = await app.inject({
      method: "GET",
      url: `/v1/nests/${nestId}/items/delete-preview`,
      query: { path: "shelf/box" },
    });
    const seen = String(listed.headers["nido-move-count"]);
    const { id } = (await post("/moves", { from: "shelf", to: "rack" })).json<{ id: string }>();
    const state = async () =>
      (
        await app.inject({ method: "GET", url: `/v1/nests/${nestId}/moves/${id}` })
      ).json<MovePreview>().state;
    while ((await state()) === "planning") await Bun.sleep(10);

    const save = await holdInChild({ kind: "together" });
    const upload = await holdInChild({ kind: "receive", folder: "rack/box" });
    try {
      await post(`/moves/${id}/run`, { confirmed: true });
      let answered = false;
      const trashed = post("/trash", { path: "shelf/box", seen }).then((answer) => {
        answered = true;
        return answer;
      });
      await Bun.sleep(300);
      await save.stdin.end();
      while ((await state()) === "running") await Bun.sleep(10);
      expect(await state()).toBe("complete");
      await Bun.sleep(500);
      expect(answered).toBe(false);
      expect(existsSync(join(nest, "rack", "box", "x.txt"))).toBe(true);

      await upload.stdin.end();
      expect((await trashed).statusCode).toBe(200);
      expect(existsSync(join(nest, "rack", "box"))).toBe(false);
    } finally {
      for (const child of [save, upload]) {
        child.kill();
        await child.exited;
      }
    }
  }, 30_000);
});

describe("changes in a Nest whose .nido can't be written", () => {
  async function changes() {
    const saveEdits = [
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "paragraph", inline: [{ type: "text", value: "TWO" }] },
            continues: "b1",
            children: [],
          },
        ],
      },
    ];
    const { revision } = (
      await app.inject({
        method: "GET",
        url: `/v1/nests/${nestId}/items/document`,
        query: { path: "plan.md" },
      })
    ).json<{ revision: string }>();
    const save = { path: "plan.md", id: pageId, revision, edits: saveEdits };
    return {
      save: await post("/items/document/edits", save),
      identify: await post("/items/identify", { path: "plan.md" }),
      createPage: await post("/items/create", { kind: "page", folder: ".", name: "New" }),
      createFolder: await post("/items/create", { kind: "folder", folder: ".", name: "Made" }),
      trash: await post("/trash", { path: "plan.md" }),
      delete: await post("/items/delete", { path: "folder", confirmed: true }),
    };
  }

  let pageId = "";
  beforeEach(async () => {
    pageId = (await post("/items/identify", { path: "plan.md" })).json<{ id: string }>().id;
  });

  // Root can bypass these permissions, and Windows doesn't enforce them through chmod.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "go ahead when it's read-only, with the same answers as without turns",
    async () => {
      await rm(join(nest, ".nido", "catalog"), { recursive: true, force: true });
      await chmod(join(nest, ".nido"), 0o555);
      const answers = await changes();
      expect(answers.save.statusCode).toBe(200);
      expect(await readFile(join(nest, "plan.md"), "utf8")).toEndWith("one\n\nTWO\n");
      expect(answers.identify.json()).toMatchObject({ id: pageId, created: false });
      expect(answers.createPage.statusCode).toBe(201);
      expect(answers.createFolder.statusCode).toBe(201);
      expect(answers.delete.json()).toMatchObject({ status: "deleted" });
      expect(existsSync(join(nest, "folder"))).toBe(false);
      expect(answers.trash.statusCode).toBe(403);
      expect(answers.trash.json<object>()).toEqual({
        error: {
          code: "not-permitted",
          message: "Unable to move `plan.md` to trash: you don't have the necessary permissions.",
        },
      });
    },
  );

  test("go ahead when it's missing, with the same answers as without turns", async () => {
    await rm(join(nest, ".nido"), { recursive: true });
    const answers = await changes();
    // Saving and identifying a page still require `.nido` even without a ticket.
    expect(answers.save.statusCode).toBe(500);
    expect(answers.identify.statusCode).toBe(500);
    expect(answers.createPage.statusCode).toBe(201);
    expect(answers.createFolder.statusCode).toBe(201);
    expect(answers.delete.json()).toMatchObject({ status: "deleted" });
    expect(answers.trash.statusCode).toBe(409);
    expect(answers.trash.json<object>()).toEqual({
      error: {
        code: "no-nido-folder",
        message: "Unable to move `plan.md` to trash: the Nest has no `.nido` folder.",
      },
    });
    expect(existsSync(join(nest, ".nido"))).toBe(false);
  });
});
