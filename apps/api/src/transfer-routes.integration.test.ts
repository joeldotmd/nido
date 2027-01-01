import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as core from "@nido/core";
import {
  createId,
  createNidoPageDocument,
  executeContentTransfer,
  readTransferProgress,
} from "@nido/core";
import type {
  MovePreview,
  TransferProgressReport,
  UnfinishedTransfers,
} from "@nido/core/move-review";
import {
  acquireCatalogLock,
  buildSampleHome,
  nodeFileSystem,
  type SampleNest,
} from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { createMovePreviews } from "./move-previews.js";
import { ANOTHER_MOVE_RUNNING, registerMoveRoutes } from "./move-routes.js";
import { NestQueue } from "./nest-queue.js";
import { registerTransferRoutes } from "./transfer-routes.js";

let dir = "";
let homePath = "";
let nest: SampleNest;
let otherNest: SampleNest;
let app: FastifyInstance;

const PLAN = createNidoPageDocument(createId(), "# Plan\n");
const TRIP = {
  "trip/plan.md": PLAN,
  "trip/notes.md": "[the plan](plan.md)\n",
  "inbox/trip-links.md": "[[trip/plan]]\n[the plan](../trip/plan.md)\n",
  "inbox/kept.md": "[[trip/plan]]\n",
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-transfers-"));
  const home = await buildSampleHome(dir, { variant: "full" });
  homePath = home.homePath;
  const [first, second] = home.nests;
  if (!first || !second) throw new Error("The sample Home needs two Nests");
  nest = first;
  otherNest = second;
  for (const [path, text] of Object.entries(TRIP)) {
    await mkdir(dirname(join(nest.path, path)), { recursive: true });
    await writeFile(join(nest.path, path), text);
  }
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

type FileSystem = typeof nodeFileSystem;

/** The file system a run gets, by the move's ID. Node's unless a test sets one. */
let runFs: (id: string) => FileSystem = () => nodeFileSystem;

/** The Nests with a move or a finish running in the app `appWithRunFs` made. */
let movingNests = new Set<string>();

/** An app with the move and transfer routes, as the API registers them, whose runs use `runFs`. */
async function appWithRunFs(fs: (id: string) => FileSystem): Promise<void> {
  runFs = fs;
  await app.close();
  app = createBareRoutesApp();
  movingNests = new Set<string>();
  const idMaps = { forget() {} };
  await registerMoveRoutes(app, {
    homePath,
    previews: createMovePreviews(),
    movingNests,
    idMaps,
    execute: (plan, approval) => executeContentTransfer(plan, approval, { fs: runFs(plan.id) }),
  });
  await registerTransferRoutes(app, { homePath, movingNests, idMaps });
}

/** The file system's methods that change a file. */
const CHANGES = /^(write|append|mkdir|remove|rename|copy)/;

/**
 * Node's file system, with `act` called before the first change made once the move's record says
 * `when`. "stop" fails that change and every later one, so the record stays as a process that's
 * gone would leave it.
 */
function actingAt(
  id: string,
  when: (progress: TransferProgressReport) => boolean,
  act: "stop" | (() => Promise<void>),
): FileSystem {
  let acted = false;
  async function beforeChange() {
    if (!acted) {
      const progress = await readTransferProgress(nest.path, id);
      if (progress && when(progress)) {
        acted = true;
        if (act !== "stop") await act();
      }
    }
    if (acted && act === "stop") throw new Error("simulated stop");
  }
  const changing =
    <A extends unknown[]>(change: ((...args: A) => Promise<void>) | undefined) =>
    async (...args: A) => {
      await beforeChange();
      if (!change) throw new Error("Node's file system can't make this change");
      return change(...args);
    };
  const fs = nodeFileSystem;
  const wrapped: FileSystem = {
    ...fs,
    writeText: changing(fs.writeText),
    appendText: changing(fs.appendText),
    writeTextExclusive: changing(fs.writeTextExclusive),
    writeBytesExclusive: changing(fs.writeBytesExclusive),
    copyFileExclusive: changing(fs.copyFileExclusive),
    mkdir: changing(fs.mkdir),
    mkdirExclusive: changing(fs.mkdirExclusive),
    rename: changing(fs.rename),
    remove: changing(fs.remove),
    removeFile: changing(fs.removeFile),
    removeDirectory: changing(fs.removeDirectory),
  };
  // A change method added to the file system later must be wrapped too, or "stop" misses it.
  const kept = Object.entries(wrapped).filter(
    ([name, method]) => CHANGES.test(name) && Object.entries(fs).some(([, m]) => m === method),
  );
  if (kept.length > 0) throw new Error(`Not wrapped: ${kept.map(([name]) => name).join(", ")}`);
  return wrapped;
}

const startMove = (payload: object, nestId = nest.id) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/moves`, payload });

const getMove = (id: string, nestId = nest.id) =>
  app.inject({ method: "GET", url: `/v1/nests/${nestId}/moves/${id}` });

const runMove = (id: string, nestId = nest.id) =>
  app.inject({
    method: "POST",
    url: `/v1/nests/${nestId}/moves/${id}/run`,
    payload: { confirmed: true },
  });

const listTransfers = (nestId = nest.id, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url: `/v1/nests/${nestId}/transfers`, headers });

const recover = (id: string, nestId = nest.id, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/transfers/${id}/recover`, headers });

/** Asks for a move's state until `done` says it's settled. */
async function waitForMove(id: string, done: (state: MovePreview) => boolean) {
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    const state = (await getMove(id)).json<MovePreview>();
    if (done(state)) return state;
    await Bun.sleep(10);
  }
  throw new Error("The move didn't settle");
}

const previewed = async (payload: object) => {
  const { id } = (await startMove(payload)).json<{ id: string }>();
  const ready = await waitForMove(id, (state) => state.state !== "planning");
  expect(ready.state).toBe("ready");
  return id;
};

const ran = (id: string) => waitForMove(id, (state) => state.state !== "running");

/** Asks for the list until no transfer in it is running. */
async function settledList(): Promise<UnfinishedTransfers> {
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    const list = (await listTransfers()).json<UnfinishedTransfers>();
    if (!list.transfers.some((transfer) => transfer.running)) return list;
    await Bun.sleep(10);
  }
  throw new Error("The finish didn't end");
}

/** Previews and runs `trip` to `archive/trip`, or `payload`, which stops where `when` says. Returns its ID. */
async function stoppedMove(
  when: (progress: TransferProgressReport) => boolean,
  payload: object = { from: "trip", to: "archive/trip" },
) {
  await appWithRunFs((id) => actingAt(id, when, "stop"));
  const id = await previewed(payload);
  expect((await runMove(id)).statusCode).toBe(202);
  const state = await ran(id);
  runFs = () => nodeFileSystem;
  return { id, state };
}

async function expectMoved() {
  expect(await readFile(join(nest.path, "archive/trip/plan.md"), "utf8")).toBe(PLAN);
  expect(existsSync(join(nest.path, "trip"))).toBe(false);
  expect(await readFile(join(nest.path, "inbox/kept.md"), "utf8")).toBe("[[archive/trip/plan]]\n");
}

const STOPS: [string, (progress: TransferProgressReport) => boolean, "roll-back" | "finish"][] = [
  ["copying", (p) => p.stage === "copying" && p.entries.copied >= 1, "roll-back"],
  ["verifying", (p) => p.stage === "verifying", "finish"],
  ["removing-source", (p) => p.stage === "removing-source" && p.entries.removed >= 1, "finish"],
  ["updating-links", (p) => p.stage === "updating-links" && p.linkFiles.done >= 1, "finish"],
  ["finalizing", (p) => p.stage === "finalizing", "finish"],
];

describe("POST /v1/nests/:nestId/transfers/:id/recover", () => {
  for (const [stage, when, recovery] of STOPS) {
    test(`finishes a move stopped while ${stage}, then refuses a second finish`, async () => {
      const { id, state } = await stoppedMove(when);
      // Stopped while copying, it can't undo the copy either, which throws.
      expect(state).toMatchObject(
        recovery === "roll-back" || stage === "verifying"
          ? { state: "failed", error: { code: "internal-error" } }
          : { state: "interrupted", recovery: "required", message: "simulated stop" },
      );

      const listed = await listTransfers();
      expect(listed.statusCode).toBe(200);
      expect(listed.json<UnfinishedTransfers>()).toEqual({
        transfers: [
          {
            id,
            operation: "move",
            sourcePath: "trip",
            targetPath: "archive/trip",
            startedAt: expect.any(String),
            recovery,
            running: false,
          },
        ],
        unreadable: [],
      });

      const started = await recover(id);
      expect(started.statusCode).toBe(202);
      expect(started.json<unknown>()).toEqual({ id });
      expect(await settledList()).toEqual({ transfers: [], unreadable: [] });
      if (recovery === "roll-back") {
        expect(await readFile(join(nest.path, "trip/plan.md"), "utf8")).toBe(PLAN);
        expect(existsSync(join(nest.path, "archive/trip"))).toBe(false);
        expect(await readFile(join(nest.path, "inbox/kept.md"), "utf8")).toBe(
          TRIP["inbox/kept.md"],
        );
      } else {
        await expectMoved();
      }

      const again = await recover(id);
      expect(again.statusCode).toBe(404);
      expect(again.json<unknown>()).toEqual({ error: { code: "transfer-not-found" } });
    });
  }

  test("names the copied files a rollback kept, after the transfer left the list", async () => {
    const { id } = await stoppedMove((p) => p.stage === "copying" && p.entries.copied >= 2);
    const copied = await readdir(join(nest.path, "archive/trip"));
    expect(copied).toHaveLength(1);
    await writeFile(join(nest.path, "trip", copied[0]!), "edited\n");

    expect((await recover(id)).statusCode).toBe(202);

    const kept = [{ id, paths: [`archive/trip/${copied[0]}`] }];
    expect(await settledList()).toEqual({ transfers: [], unreadable: [], kept });
    expect(await settledList()).toEqual({ transfers: [], unreadable: [], kept });
    expect(await readFile(join(nest.path, "trip", copied[0]!), "utf8")).toBe("edited\n");
  });

  test("refuses a second finish and a move while one finishes", async () => {
    await writeFile(join(nest.path, "inbox/other.md"), "other\n");
    const { id } = await stoppedMove((p) => p.stage === "removing-source");
    const other = await previewed({ from: "inbox/other.md", to: "other.md" });
    // The finish waits for the catalog at its last step, until it's released.
    const release = await acquireCatalogLock(nest.path);
    try {
      expect((await recover(id)).statusCode).toBe(202);
      const second = await recover(id);
      expect(second.statusCode).toBe(409);
      expect(second.json<unknown>()).toEqual({ error: { code: "transfer-running" } });
      // The finish's own progress, from the record it keeps up to date.
      expect((await listTransfers()).json<UnfinishedTransfers>().transfers).toEqual([
        expect.objectContaining({
          id,
          running: true,
          progress: expect.objectContaining({ stage: expect.any(String) }),
        }),
      ]);
      const move = await runMove(other);
      expect(move.statusCode).toBe(409);
      expect(move.json<unknown>()).toEqual({
        error: { code: "move-running", message: ANOTHER_MOVE_RUNNING },
      });
    } finally {
      await release();
    }
    expect(await settledList()).toEqual({ transfers: [], unreadable: [] });
    await expectMoved();
    // The transfer list can be empty before the API accepts another move.
    while (movingNests.has(nest.id)) await Bun.sleep(10);
    expect((await runMove(other)).statusCode).toBe(202);
    expect(await ran(other)).toMatchObject({ state: "complete" });
  });

  // Let the first move finish while Core reads the second record. By then Core
  // has made its last check of the first record, so only the API knows the move
  // was running when the request started.
  test("lists a finish that ends while the list is read as running, not as unfinished", async () => {
    const { id } = await stoppedMove((p) => p.stage === "removing-source");
    await writeFile(join(nest.path, "inbox/other.md"), "other\n");
    const { id: other } = await stoppedMove((p) => p.stage === "removing-source", {
      from: "inbox/other.md",
      to: "other.md",
    });
    // The finish waits to start until the list has read its record.
    let start = () => {};
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const recoverNow = core.recoverContentTransfer;
    const recovering = spyOn(core, "recoverContentTransfer").mockImplementation(
      async (nestRootPath, transferId, options) => {
        await started;
        return recoverNow(nestRootPath, transferId, options);
      },
    );
    const listNow = core.listUnfinishedTransfers;
    let finishedWhileListing = false;
    try {
      expect((await recover(id)).statusCode).toBe(202);
      let readFinishing = false;
      const listing = spyOn(core, "listUnfinishedTransfers").mockImplementation((nestRootPath) =>
        listNow(nestRootPath, {
          fs: {
            ...nodeFileSystem,
            async readText(path: string) {
              const text = await nodeFileSystem.readText(path);
              if (path.endsWith(`${id}.json`)) readFinishing = true;
              if (readFinishing && !finishedWhileListing && path.endsWith(`${other}.json`)) {
                finishedWhileListing = true;
                start();
                while (movingNests.has(nest.id)) await Bun.sleep(10);
              }
              return text;
            },
          },
        }),
      );
      try {
        expect((await listTransfers()).json<UnfinishedTransfers>().transfers).toEqual([
          expect.objectContaining({ id, running: true }),
          expect.objectContaining({ id: other, running: false }),
        ]);
      } finally {
        listing.mockRestore();
      }
    } finally {
      start();
      recovering.mockRestore();
    }
    expect(finishedWhileListing).toBe(true);
    expect(await settledList()).toEqual({
      transfers: [expect.objectContaining({ id: other, running: false })],
      unreadable: [],
    });
    await expectMoved();
  });

  test("says why a finish didn't, and leaves the move to finish", async () => {
    const { id } = await stoppedMove((p) => p.stage === "removing-source");
    // The copy changed since it was made, so it can't be checked.
    await writeFile(join(nest.path, "archive/trip/notes.md"), "changed\n");
    expect((await recover(id)).statusCode).toBe(202);
    const list = await settledList();
    expect(list.transfers).toEqual([
      expect.objectContaining({
        id,
        running: false,
        error: {
          code: "transfer-interrupted",
          message: "Unable to verify the transfer destination during recovery",
        },
      }),
    ]);
    expect(JSON.stringify(list)).not.toContain(dir);
  });

  test("refuses a move that's running", async () => {
    let resume = () => {};
    const resumed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let reached = () => {};
    const waiting = new Promise<void>((resolve) => {
      reached = resolve;
    });
    await appWithRunFs((id) =>
      actingAt(
        id,
        (p) => p.stage === "removing-source",
        async () => {
          reached();
          await resumed;
        },
      ),
    );
    const id = await previewed({ from: "trip", to: "archive/trip" });
    expect((await runMove(id)).statusCode).toBe(202);
    await waiting;
    expect((await listTransfers()).json<UnfinishedTransfers>().transfers).toEqual([
      expect.objectContaining({
        id,
        running: true,
        recovery: "finish",
        progress: expect.objectContaining({ stage: "removing-source" }),
      }),
    ]);
    const refused = await recover(id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<unknown>()).toEqual({ error: { code: "transfer-running" } });
    resume();
    expect(await ran(id)).toMatchObject({ state: "complete" });
    expect((await listTransfers()).json<UnfinishedTransfers>()).toEqual({
      transfers: [],
      unreadable: [],
    });
  });

  test("is 404 for an unknown transfer, another Nest's and an unknown Nest, and 403 for a host that isn't local", async () => {
    const { id } = await stoppedMove((p) => p.stage === "removing-source");
    for (const response of [await recover(createId()), await recover(id, otherNest.id)]) {
      expect(response.statusCode).toBe(404);
      expect(response.json<unknown>()).toEqual({ error: { code: "transfer-not-found" } });
    }
    expect((await listTransfers(otherNest.id)).json<UnfinishedTransfers>()).toEqual({
      transfers: [],
      unreadable: [],
    });
    for (const response of [
      await recover(id, "no-such-nest"),
      await listTransfers("no-such-nest"),
    ]) {
      expect(response.statusCode).toBe(404);
      expect(response.json<unknown>()).toEqual({ error: { code: "nest-not-found" } });
    }

    await app.close();
    app = await createSignedInApp({ homePath });
    for (const response of [
      await recover(id, nest.id, { host: "evil.example" }),
      await listTransfers(nest.id, { host: "evil.example" }),
    ]) {
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
    }
    // Refusing changed nothing: it's still there to finish.
    expect((await listTransfers()).json<UnfinishedTransfers>().transfers).toEqual([
      expect.objectContaining({ id, running: false }),
    ]);
  });
});

describe("GET /v1/nests/:nestId/transfers", () => {
  test("lists a running move whose progress can't be read, with no amount", async () => {
    let resume = () => {};
    const resumed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let reached = () => {};
    const waiting = new Promise<void>((resolve) => {
      reached = resolve;
    });
    await appWithRunFs((id) =>
      actingAt(
        id,
        (p) => p.stage === "removing-source",
        async () => {
          reached();
          await resumed;
        },
      ),
    );
    const id = await previewed({ from: "trip", to: "archive/trip" });
    expect((await runMove(id)).statusCode).toBe(202);
    await waiting;
    const read = spyOn(core, "readTransferProgress").mockRejectedValue(new Error("half written"));
    try {
      const list = await listTransfers();
      expect(list.statusCode).toBe(200);
      expect(list.json<UnfinishedTransfers>().transfers).toEqual([
        expect.objectContaining({ id, running: true, progress: null }),
      ]);
    } finally {
      read.mockRestore();
      resume();
    }
    expect(await ran(id)).toMatchObject({ state: "complete" });
  });

  test("lists a record it can't read apart, without naming the Home", async () => {
    const id = createId();
    const path = `.nido/transactions/transfers/${id}.json`;
    await mkdir(dirname(join(nest.path, path)), { recursive: true });
    // A trailing comma makes the first record invalid. Only the second record lacks a closing
    // brace.
    await writeFile(join(nest.path, path), '{ "id": 1, }');
    const malformed = await listTransfers();
    expect(malformed.json<UnfinishedTransfers>().unreadable[0]).not.toHaveProperty("reason");
    await writeFile(join(nest.path, path), "{");
    const listed = await listTransfers();
    expect(listed.statusCode).toBe(200);
    expect(listed.json<UnfinishedTransfers>()).toEqual({
      transfers: [],
      unreadable: [{ id, path, message: expect.any(String), reason: "incomplete" }],
    });
    expect(listed.body).not.toContain(dir);
    const response = await recover(id);
    expect(response.statusCode).toBe(404);

    const others: [record: string, reason: "incomplete" | "invalid" | undefined][] = [
      ['{ "steps": [{ "path": "a" }', "incomplete"],
      ['{ "steps": {}', "incomplete"],
      ['{ "id": "a\\u00', "incomplete"],
      ['{ "id": "a\\\\', "incomplete"],
      ['{ "running": tr', "incomplete"],
      ["", "incomplete"],
      ['{ "id": 1 } x', undefined],
      ['{ "id": 1, "steps": [}', undefined],
      ["not a record", undefined],
      ["{}", "invalid"],
    ];
    for (const [record, reason] of others) {
      await writeFile(join(nest.path, path), record);
      const [unreadable] = (await listTransfers()).json<UnfinishedTransfers>().unreadable;
      expect([record, unreadable?.reason]).toEqual([record, reason]);
    }
  });
});

describe("a move whose last step waits for the catalog", () => {
  const finalizing = (p: TransferProgressReport) => p.stage === "finalizing";

  test("finishes once the background monitor lets go of it", async () => {
    let released: Promise<void> | undefined;
    await appWithRunFs((id) =>
      actingAt(id, finalizing, async () => {
        const release = await acquireCatalogLock(nest.path);
        released = Bun.sleep(300).then(release);
      }),
    );
    const id = await previewed({ from: "trip", to: "archive/trip" });
    expect((await runMove(id)).statusCode).toBe(202);
    expect(await ran(id)).toMatchObject({ state: "complete" });
    await released;
    await expectMoved();
  });

  test("stops when the monitor holds it too long, and is finished afterwards", async () => {
    let release = async () => {};
    await appWithRunFs((id) =>
      actingAt(id, finalizing, async () => {
        release = await acquireCatalogLock(nest.path);
      }),
    );
    const id = await previewed({ from: "trip", to: "archive/trip" });
    expect((await runMove(id)).statusCode).toBe(202);
    try {
      const stopped = await ran(id);
      expect(stopped).toMatchObject({ state: "interrupted", recovery: "required" });
      expect(JSON.stringify(stopped)).not.toContain(dir);
      // Moved, with its links: only the catalog is left to update.
      expect(await readFile(join(nest.path, "archive/trip/plan.md"), "utf8")).toBe(PLAN);
      expect(existsSync(join(nest.path, "trip"))).toBe(false);
      expect((await listTransfers()).json<UnfinishedTransfers>().transfers).toEqual([
        expect.objectContaining({ id, running: false, recovery: "finish" }),
      ]);
    } finally {
      await release();
    }
    expect((await recover(id)).statusCode).toBe(202);
    expect(await settledList()).toEqual({ transfers: [], unreadable: [] });
    await expectMoved();
  }, 30_000);
});

test("recovery waits for an upload outside both the source and destination", async () => {
  const { id } = await stoppedMove((progress) => progress.stage === "verifying");
  await app.close();
  app = createBareRoutesApp();
  const moves = new NestQueue();
  await registerTransferRoutes(app, {
    homePath,
    movingNests: new Set(),
    idMaps: { forget() {} },
    moves,
  });
  let arrived = () => {};
  const upload = moves.stage(
    nest.id,
    "inbox",
    () => new Promise<void>((resolve) => (arrived = resolve)),
  );
  try {
    expect((await recover(id)).statusCode).toBe(202);
    await Bun.sleep(100);
    expect(existsSync(join(nest.path, "trip"))).toBe(true);
  } finally {
    arrived();
    await upload;
  }
  expect((await settledList()).transfers).toEqual([]);
  await expectMoved();
});

test("lists a move as running until the API saves the kept paths", async () => {
  const { id } = await stoppedMove((p) => p.stage === "copying" && p.entries.copied >= 2);
  const [copied] = await readdir(join(nest.path, "archive/trip"));
  await writeFile(join(nest.path, "trip", copied!), "edited\n");
  await app.close();
  app = createBareRoutesApp();
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let markRecovered = () => {};
  const recovered = new Promise<void>((resolve) => (markRecovered = resolve));
  /** Pauses after recovery removes the record so the test can request the list. */
  class SlowQueue extends NestQueue {
    override async run<T>(
      nestId: string,
      task: () => Promise<T>,
      paths?: Parameters<NestQueue["run"]>[2],
    ): Promise<T> {
      const value = await super.run(nestId, task, paths);
      markRecovered();
      await released;
      return value;
    }
  }
  await registerTransferRoutes(app, {
    homePath,
    movingNests: new Set(),
    idMaps: { forget() {} },
    moves: new SlowQueue(),
  });
  try {
    expect((await recover(id)).statusCode).toBe(202);
    await recovered;
    expect((await core.listUnfinishedTransfers(nest.path)).transfers).toEqual([]);
    expect((await listTransfers()).json<UnfinishedTransfers>()).toEqual({
      transfers: [expect.objectContaining({ id, running: true, progress: null })],
      unreadable: [],
    });
  } finally {
    release();
  }
  const kept = [{ id, paths: [`archive/trip/${copied}`] }];
  expect(await settledList()).toEqual({ transfers: [], unreadable: [], kept });
});

test("recovery waits for a change in the source Nest before deleting the original file", async () => {
  await writeFile(join(otherNest.path, "from-there.md"), "# There\n");
  const plan = await core.planContentTransfer(
    "move",
    otherNest.path,
    "from-there.md",
    nest.path,
    "from-there.md",
  );
  const fs = {
    ...nodeFileSystem,
    removeFile: async (path: string) => {
      if (path === join(otherNest.path, "from-there.md")) throw new Error("simulated stop");
      return nodeFileSystem.removeFile(path);
    },
  };
  const approval = { confirmed: true, planId: plan.id, authority: "local-cli" } as const;
  const stopped = await executeContentTransfer(plan, approval, { fs });
  expect(stopped).toMatchObject({ status: "interrupted", recovery: "required" });

  const held = await core.takeNestTurn(otherNest.path, { kind: "alone" }, { what: "change" });
  try {
    expect((await recover(plan.id)).statusCode).toBe(202);
    await Bun.sleep(300);
    expect(existsSync(join(otherNest.path, "from-there.md"))).toBe(true);
  } finally {
    await held.release();
  }
  expect((await settledList()).transfers).toEqual([]);
  expect(existsSync(join(otherNest.path, "from-there.md"))).toBe(false);
  expect(await readFile(join(nest.path, "from-there.md"), "utf8")).toBe("# There\n");
});
