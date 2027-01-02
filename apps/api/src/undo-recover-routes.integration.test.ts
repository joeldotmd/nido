import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createId,
  executeContentTransfer,
  planContentTransfer,
  recoverUndo,
  takeNestTurn,
  undoChange,
  type UndoAnswer,
} from "@nido/core";
import { killedUndo } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { MOVE_COUNT_HEADER } from "./path-log.js";
import { createSignedInApp } from "./testing/signed-in-app.js";

let homePath = "";
let one = { id: "", root: "" };
let two = { id: "", root: "" };
let app: FastifyInstance;

beforeEach(async () => {
  homePath = await mkdtemp(join(tmpdir(), "nido-api-undo-recover-"));
  const nests = ["one", "two"].map((slug) => ({ id: createId(), slug, path: `nests/${slug}` }));
  await mkdir(join(homePath, ".nido"));
  await writeFile(join(homePath, ".nido/home.json"), JSON.stringify({ version: 1, nests }));
  for (const { id, slug, path } of nests) {
    await mkdir(join(homePath, path, ".nido"), { recursive: true });
    const metadata = { version: 1, id, displayName: slug, purpose: "personal" };
    await writeFile(join(homePath, path, ".nido/nest.json"), JSON.stringify(metadata));
  }
  one = { id: nests[0]!.id, root: join(homePath, "nests/one") };
  two = { id: nests[1]!.id, root: join(homePath, "nests/two") };
  await writeFile(join(one.root, "notes.md"), "# Notes\n");
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(homePath, { recursive: true, force: true });
});

type Nest = typeof one;

async function move(to: Nest, path: string): Promise<string> {
  const plan = await planContentTransfer("move", one.root, "notes.md", to.root, path);
  const approval = { confirmed: true, planId: plan.id, authority: "local-cli" } as const;
  expect((await executeContentTransfer(plan, approval)).status).toBe("complete");
  return plan.id;
}

const send = (nest: Nest, method: "GET" | "POST", url: string, payload?: object) =>
  app.inject({ method, url: `/v1/nests/${nest.id}${url}`, ...(payload && { payload }) });

async function recover(nest: Nest, id: string) {
  const answer = await send(nest, "POST", `/undos/${id}/recover`);
  return { status: answer.statusCode, body: answer.json<unknown>() };
}

const state = async (nest: Nest, id: string) =>
  (await send(nest, "GET", `/undos/${id}`)).json<UndoAnswer>();

async function ended(nest: Nest, id: string) {
  for (;;) {
    const answer = await state(nest, id);
    if (answer.state !== "running") return answer;
    await Bun.sleep(20);
  }
}

/** Try to trash an item using the path from an earlier listing. */
async function oldPath(nest: Nest, path: string, seen: string) {
  const answer = await send(nest, "POST", "/trash", { path, seen });
  return answer.json<{ error?: { code: string } }>().error?.code;
}

const reading = async (nest: Nest) =>
  String((await send(nest, "GET", "/items?path=.")).headers[MOVE_COUNT_HEADER]);

const refused = (status: number, code: string) => ({ status, body: { error: { code } } });

type KilledAt = "copyFileExclusive" | "removeFile";

const killed = (nest: Nest, changeId: string, at: KilledAt = "copyFileExclusive") =>
  killedUndo(nest.root, changeId, { homePath, at });

describe("finishing an undo that stopped", () => {
  test("finishes the pending move and rejects the old path from an earlier listing", async () => {
    const id = await killed(one, await move(one, "moved.md"));
    const seen = await reading(one);

    expect(await recover(one, id)).toEqual({ status: 202, body: { id } });

    expect(await ended(one, id)).toMatchObject({ state: "complete", steps: [{ to: "notes.md" }] });
    expect(await readFile(join(one.root, "notes.md"), "utf8")).toBe("# Notes\n");
    expect(await oldPath(one, "moved.md", seen)).toBe("reading-stale");
    expect(await recover(one, id)).toEqual(refused(404, "undo-not-found"));
  }, 60_000);

  test("locks both Nests and runs only in the Nest where the undo started", async () => {
    const id = await killed(one, await move(two, "notes.md"), "removeFile");
    const seen = [await reading(one), await reading(two)];
    expect(await recover(two, id)).toEqual(refused(404, "undo-not-found"));

    const held = await takeNestTurn(two.root, { kind: "alone" }, { what: "change" });
    try {
      expect((await recover(one, id)).status).toBe(202);
      await Bun.sleep(300);
      expect(await state(one, id)).toMatchObject({ state: "running" });
    } finally {
      await held.release();
    }

    expect((await ended(one, id)).state).toBe("complete");
    expect(existsSync(join(two.root, "notes.md"))).toBe(false);
    expect(await oldPath(one, "notes.md", seen[0]!)).toBe("reading-stale");
    expect(await oldPath(two, "notes.md", seen[1]!)).toBe("reading-stale");
  }, 60_000);

  test("accepts only one of two simultaneous recovery requests", async () => {
    const id = await killed(one, await move(one, "moved.md"));

    const answers = await Promise.all([recover(one, id), recover(one, id)]);

    expect(answers).toContainEqual({ status: 202, body: { id } });
    expect(answers).toContainEqual(refused(409, "undo-running"));
    expect((await ended(one, id)).state).toBe("complete");
  }, 60_000);

  test("allows repeated retries and reports the undo as running during recovery", async () => {
    const changeId = await move(one, "moved.md");
    // A file in place of the audit directory blocks the final write.
    const records = join(one.root, ".nido/audit/undos");
    await writeFile(records, "");
    const { id } = (await send(one, "POST", "/undos", { changeId })).json<{ id: string }>();
    const incomplete = { state: "failed", error: { code: "incomplete" }, steps: [{}] };
    expect(await ended(one, id)).toMatchObject(incomplete);

    expect((await recover(one, id)).status).toBe(202);
    expect(await ended(one, id)).toMatchObject(incomplete);

    await rm(records);
    const held = await takeNestTurn(one.root, { kind: "alone" }, { what: "change" });
    try {
      expect((await recover(one, id)).status).toBe(202);
      expect(await state(one, id)).toEqual({ id, state: "running", moveId: null });
      expect(await recover(one, id)).toEqual(refused(409, "undo-running"));
    } finally {
      await held.release();
    }
    expect(await ended(one, id)).toMatchObject({ id, state: "complete", undid: changeId });
  });
});

describe("when another program is finishing the same undo", () => {
  test("reports the undo as running and takes over if the other program stops", async () => {
    const id = await killed(one, await move(one, "moved.md"));
    const journal = join(one.root, `.nido/transactions/undos/${id}.json`);
    const script = `
      const { currentProcessIdentity } = await import(process.argv[1]);
      console.log(JSON.stringify(await currentProcessIdentity()));
      setInterval(() => {}, 1000);
    `;
    const core = import.meta.resolve("@nido/core");
    const other = Bun.spawn([process.execPath, "-e", script, core], { stdout: "pipe" });
    try {
      const { value } = await other.stdout.getReader().read();
      const runner: unknown = JSON.parse(new TextDecoder().decode(value));
      const held = await takeNestTurn(one.root, { kind: "alone" }, { what: "change" });
      expect((await recover(one, id)).status).toBe(202);
      const stopped: object = JSON.parse(await readFile(journal, "utf8"));
      await writeFile(journal, JSON.stringify({ ...stopped, runner }));
      await held.release();

      await Bun.sleep(1000);
      const seen = await reading(one);
      await Bun.sleep(1500);
      expect(await state(one, id)).toMatchObject({ state: "running" });
      // Logging the same move again would invalidate earlier listings.
      expect(await reading(one)).toBe(seen);
    } finally {
      other.kill();
      await other.exited;
    }
    expect((await ended(one, id)).state).toBe("complete");
  }, 60_000);

  test("finishes the undo once an empty recovery lock is 1m old", async () => {
    const id = await killed(one, await move(one, "moved.md"));
    const lock = join(one.root, `.nido/transactions/undos/${id}.recovering`);
    await writeFile(lock, "");
    const old = new Date(Date.now() - 61_000);
    await utimes(lock, old, old);

    expect((await recover(one, id)).status).toBe(202);
    expect((await ended(one, id)).state).toBe("complete");
  }, 60_000);

  test("reports completion no matter which program finishes first", async () => {
    const id = await killed(one, await move(one, "moved.md"));
    const held = await takeNestTurn(one.root, { kind: "alone" }, { what: "change" });
    expect((await recover(one, id)).status).toBe(202);
    const other = recoverUndo(one.root, id, { authority: "local-cli", homePath });
    await held.release();

    await Promise.allSettled([other]);
    expect((await ended(one, id)).state).toBe("complete");
    expect(await recover(one, id)).toEqual(refused(404, "undo-not-found"));
  }, 60_000);
});

describe("refusing to finish an undo", () => {
  test("returns 404 for a completed undo, a change ID, or an unknown or invalid ID", async () => {
    const changeId = await move(one, "moved.md");
    const { id } = await undoChange(one.root, changeId, { authority: "local-cli" });
    for (const other of [id, changeId, createId(), "nope"]) {
      expect(await recover(one, other)).toEqual(refused(404, "undo-not-found"));
    }
  });

  test("returns 409 with the path to the unreadable undo journal", async () => {
    const id = createId();
    const damagedFile = `.nido/transactions/undos/${id}.json`;
    await mkdir(join(one.root, ".nido/transactions/undos"), { recursive: true });
    await writeFile(join(one.root, damagedFile), "{");

    expect(await recover(one, id)).toMatchObject({
      status: 409,
      body: { error: { code: "unfinished", cause: "earlier-undo", damagedFile } },
    });
  });
});
