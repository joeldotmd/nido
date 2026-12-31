import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  MoveBlocksAnswer,
  PageDocument,
  UndoAnswer,
  UndoStarted,
} from "@nido/core/content-contract";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

let dir = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-block-move-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath: home.homePath });
  await writeFile(join(nest.path, "trip.md"), "One\n\n# Hotel\n\nThree\n");
  await writeFile(join(nest.path, "lisbon.md"), "Plan\n");
  await writeFile(join(nest.path, "links.md"), "[h](trip.md#hotel)\n");
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const text = (path: string) => readFile(join(nest.path, path), "utf8");

const revisionOf = async (path: string) =>
  (
    await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/items/document`,
      query: { path },
    })
  ).json<PageDocument>().revision;

const move = (payload: object, nestId = nest.id) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/items/document/move-blocks`, payload });

const hotel = { parent: null, from: 1, to: 2 };

describe("moving blocks between pages and into folders", () => {
  test("moves blocks, updates incoming links, and returns both page revisions", async () => {
    const revision = await revisionOf("trip.md");
    const response = await move({ path: "trip.md", revision, blocks: hotel, target: "lisbon.md" });
    expect(response.statusCode).toBe(200);
    expect(response.json<MoveBlocksAnswer>()).toEqual({
      status: "moved",
      changeId: expect.any(String),
      source: { path: "trip.md", revision: await revisionOf("trip.md") },
      targets: [{ path: "lisbon.md", revision: await revisionOf("lisbon.md") }],
      links: { updated: 1, skipped: [] },
    });
    expect(await text("trip.md")).toBe("One\n\nThree\n");
    expect(await text("lisbon.md")).toBe("Plan\n\n# Hotel\n");
    expect(await text("links.md")).toBe("[h](lisbon.md#hotel)\n");
  });

  test("undoes a move by its change ID", async () => {
    const revision = await revisionOf("trip.md");
    const moved = await move({ path: "trip.md", revision, blocks: hotel, target: "lisbon.md" });
    const { changeId } = moved.json<{ changeId: string }>();
    const url = `/v1/nests/${nest.id}/undos`;
    const started = await app.inject({ method: "POST", url, payload: { changeId } });
    const { id } = started.json<UndoStarted>();
    let answer: UndoAnswer;
    do answer = (await app.inject({ method: "GET", url: `${url}/${id}` })).json<UndoAnswer>();
    while (answer.state === "running");
    expect(answer).toMatchObject({
      state: "complete",
      undid: changeId,
      steps: [{ action: "move-blocks", path: "trip.md", kept: [] }],
    });
    expect(await revisionOf("trip.md")).toBe(revision);
    expect(await text("lisbon.md")).toBe("Plan\n");
    expect(await text("links.md")).toBe("[h](trip.md#hotel)\n");
  });

  test("creates a page that can be opened immediately and rejects invalid folder requests", async () => {
    const revision = await revisionOf("trip.md");
    const body = { path: "trip.md", revision, blocks: hotel, newPages: "one" };
    const response = await move({ ...body, target: "." });
    expect(response.statusCode).toBe(200);
    expect(response.json<MoveBlocksAnswer>()).toMatchObject({
      status: "moved",
      targets: [{ path: "hotel", revision: await revisionOf("hotel") }],
    });
    expect(await text("links.md")).toBe("[h](hotel)\n");
    const again = { ...body, revision: await revisionOf("trip.md") };
    const missing = await move({ ...again, target: "missing" });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({ error: { code: "folder-not-found" } });
    expect((await move({ ...again, target: ".", newPages: "some" })).statusCode).toBe(400);
  });

  test("runs concurrent moves in sequence and rejects the stale revision", async () => {
    const revision = await revisionOf("trip.md");
    const body = { path: "trip.md", revision, blocks: hotel, target: "lisbon.md" };
    const codes = (await Promise.all([move(body), move(body)])).map(({ statusCode }) => statusCode);
    expect(codes.sort()).toEqual([200, 409]);
    expect(await text("lisbon.md")).toBe("Plan\n\n# Hotel\n");
  });

  test("reports why the move failed and leaves both pages unchanged", async () => {
    const revision = await revisionOf("trip.md");
    const body = { path: "trip.md", revision, blocks: hotel, target: "lisbon.md" };
    const answers = [
      await move({ ...body, revision: "older" }),
      await move({ ...body, target: "trip.md" }),
      await move({ ...body, blocks: { ...hotel, from: 7, to: 8 } }),
    ].map((response) => [response.statusCode, response.json<MoveBlocksAnswer>().status]);
    expect(answers).toEqual([
      [409, "source-changed"],
      [422, "same-page"],
      [422, "no-such-blocks"],
    ]);
    expect((await move({ ...body, target: "missing.md" })).statusCode).toBe(404);
    expect((await move({ ...body, target: "../outside.md" })).statusCode).toBeGreaterThanOrEqual(
      400,
    );
    expect((await move({ ...body, blocks: {} })).statusCode).toBe(400);
    expect((await move(body, "no-nest")).statusCode).toBe(404);
    expect(await text("trip.md")).toBe("One\n\n# Hotel\n\nThree\n");
    expect(await text("lisbon.md")).toBe("Plan\n");
  });
});
