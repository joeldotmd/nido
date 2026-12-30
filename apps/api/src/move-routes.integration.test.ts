import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import {
  ContentInspectError,
  createId,
  createNidoPageDocument,
  executeContentTransfer,
  updateSettings,
} from "@nido/core";
import type { MovePreview, MovePreviewEdits } from "@nido/core/move-review";
import { buildSampleHome, nodeFileSystem, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { createMovePreviews } from "./move-previews.js";
import { ANOTHER_MOVE_RUNNING, registerMoveRoutes } from "./move-routes.js";
import { NestQueue } from "./nest-queue.js";
import { registerUploadRoutes } from "./upload-routes.js";

let dir = "";
let homePath = "";
let nest: SampleNest;
let otherNest: SampleNest;
let app: FastifyInstance;

const TRIP = {
  "trip/plan.md": createNidoPageDocument(createId(), "# Plan\n"),
  "trip/notes.md": "[the plan](plan.md)\n",
  "inbox/trip-links.md": "[[trip/plan]]\n[the plan](../trip/plan.md)\n",
  "inbox/kept.md": "[[trip/plan]]\n",
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-moves-"));
  const home = await buildSampleHome(dir, { variant: "full" });
  homePath = home.homePath;
  [nest, otherNest] = home.nests as [SampleNest, SampleNest];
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

const startMove = (payload: object, nestId = nest.id, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/moves`, payload, headers });

const getMove = (id: string, nestId = nest.id) =>
  app.inject({ method: "GET", url: `/v1/nests/${nestId}/moves/${id}` });

const getEdits = (id: string, file: string, nestId = nest.id) =>
  app.inject({
    method: "GET",
    url: `/v1/nests/${nestId}/moves/${id}/edits?file=${encodeURIComponent(file)}`,
  });

/** Starts a preview and waits for Core's plan, as the Web app does by asking each second. */
async function preview(payload: object): Promise<MovePreview> {
  const started = await startMove(payload);
  expect(started.statusCode).toBe(202);
  const { id } = started.json<{ id: string }>();
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const answer = await getMove(id);
    expect(answer.statusCode).toBe(200);
    const state = answer.json<MovePreview>();
    if (state.state !== "planning") return state;
    await Bun.sleep(10);
  }
  throw new Error("The preview didn't finish");
}

const runMove = (
  id: string,
  payload: object = { confirmed: true },
  nestId = nest.id,
  headers: Record<string, string> = {},
) => app.inject({ method: "POST", url: `/v1/nests/${nestId}/moves/${id}/run`, payload, headers });

/** Asks for a move's state each few milliseconds until it's no longer running. */
async function finished(id: string, nestId = nest.id): Promise<MovePreview> {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const state = (await getMove(id, nestId)).json<MovePreview>();
    if (state.state !== "running") return state;
    await Bun.sleep(10);
  }
  throw new Error("The move didn't finish");
}

/** Something a test opens when it's ready for the move to go on. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

/**
 * Register only the move and upload routes. If the test supplies `waitAt`, pause before removing
 * the first file from `trip`. Call `reached` when the pause starts.
 */
async function appWithRun(waitAt?: Promise<void>, reached?: () => void): Promise<void> {
  await app.close();
  app = createBareRoutesApp();
  let waited = false;
  const fs = {
    ...nodeFileSystem,
    async removeFile(path: string) {
      if (!waited && waitAt && path.startsWith(join(nest.path, "trip"))) {
        waited = true;
        reached?.();
        await waitAt;
      }
      await nodeFileSystem.removeFile!(path);
    },
  };
  const moves = new NestQueue();
  await registerUploadRoutes(app, { homePath, moves });
  await registerMoveRoutes(app, {
    homePath,
    moves,
    previews: createMovePreviews(),
    movingNests: new Set(),
    idMaps: { forget() {} },
    execute: (plan, approval) => executeContentTransfer(plan, approval, { fs }),
  });
}

/** Every file and folder in the Home, with its size, time and content hash. */
async function homeState(): Promise<Record<string, string>> {
  const state: Record<string, string> = {};
  for (const entry of await readdir(homePath, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const info = await stat(path).catch(() => null);
    if (!info) continue;
    const hash = info.isFile()
      ? createHash("sha256")
          .update(await readFile(path))
          .digest("hex")
      : "";
    state[path] = `${info.size} ${info.mtimeMs} ${hash}`;
  }
  return state;
}

/** Even a blocked move can create the ticket folder and change its parent folders' timestamps. */
function withoutTickets(state: Record<string, string>): Record<string, string> {
  const nido = join(nest.path, ".nido");
  const tickets = join(nido, "catalog", "changes");
  return Object.fromEntries(
    Object.entries(state).filter(
      ([path]) =>
        path !== nido &&
        path !== join(nido, "catalog") &&
        path !== tickets &&
        !path.startsWith(tickets + sep),
    ),
  );
}

describe("POST /v1/nests/:nestId/moves", () => {
  test("previews a move with its links, and writes nothing", async () => {
    const before = await homeState();
    const ready = await preview({ from: "trip", to: "archive/trip" });
    expect(ready).toEqual({
      id: expect.any(String),
      from: "trip",
      to: "archive/trip",
      state: "ready",
      review: {
        links: "3 to update in 2 files: 2 staying",
        files: [
          { path: "inbox/kept.md", moves: null, links: "1 link" },
          { path: "inbox/trip-links.md", moves: null, links: "2 links" },
        ],
        unfixed: [],
      },
    });
    expect(JSON.stringify(ready)).not.toContain(dir);
    expect(await homeState()).toEqual(before);
  });

  test("gives one file's edits when it's opened", async () => {
    const ready = await preview({ from: "trip", to: "archive/trip" });
    const response = await getEdits(ready.id, "inbox/trip-links.md");
    expect(response.statusCode).toBe(200);
    expect(response.json<MovePreviewEdits>()).toEqual({
      path: "inbox/trip-links.md",
      edits: [
        { line: 1, before: "[[trip/plan]]", after: "[[archive/trip/plan]]" },
        {
          line: 2,
          before: "[the plan](../trip/plan.md)",
          after: "[the plan](../archive/trip/plan.md)",
        },
      ],
    });

    const notInMove = await getEdits(ready.id, "trip/notes.md");
    expect(notInMove.statusCode).toBe(404);
    expect(notInMove.json<unknown>()).toEqual({ error: { code: "file-not-in-move" } });
  });

  test("leaves links as written when asked, and says they'll break", async () => {
    const all = await preview({ from: "trip", to: "archive/trip", leaveLinks: true });
    expect(all).toMatchObject({ state: "ready", review: { links: "None to update", files: [] } });
    if (all.state !== "ready") throw new Error("not ready");
    expect(all.review.unfixed.map((link) => [link.path, link.reason])).toEqual([
      ["inbox/kept.md", "You chose not to update links"],
      ["inbox/trip-links.md", "You chose not to update links"],
      ["inbox/trip-links.md", "You chose not to update links"],
    ]);

    const one = await preview({
      from: "trip",
      to: "archive/trip",
      leaveLinksIn: ["inbox/kept.md"],
    });
    expect(one).toMatchObject({
      state: "ready",
      review: {
        links: "2 to update in 1 file: 1 staying",
        files: [{ path: "inbox/trip-links.md" }],
        unfixed: [{ path: "inbox/kept.md", line: 1, link: "[[trip/plan]]" }],
      },
    });
  });

  test("is blocked by each conflict, and writes nothing", async () => {
    await symlink(join(nest.path, "trip"), join(nest.path, "inbox/trip-link"));
    const before = await homeState();
    const cases: [object, string, string][] = [
      [{ from: "trip", to: "inbox" }, "target-exists", "inbox"],
      [{ from: "trip", to: "nowhere/trip" }, "target-parent-missing", "nowhere"],
      [{ from: "trip", to: "inbox/kept.md/trip" }, "target-parent-not-directory", "inbox/kept.md"],
      [
        { from: "trip", to: "inbox/kept.md/a/trip" },
        "target-parent-not-directory",
        "inbox/kept.md",
      ],
      [{ from: "nothing", to: "archive/nothing" }, "source-not-found", "nothing"],
      [{ from: "trip", to: "trip/inner" }, "source-target-overlap", "trip/inner"],
      [{ from: "trip", to: ".nido/trip" }, "target-protected", ".nido/trip"],
      [{ from: "trip", to: "code/app/.git/trip" }, "target-protected", "code/app/.git/trip"],
      [{ from: ".nido", to: "archive/state" }, "source-protected", ".nido"],
      [{ from: "code/app/.git", to: "archive/git" }, "source-protected", "code/app/.git"],
      // Renamed in place inside a `.git`: refused as itself, not for the `.git` above its new name.
      [
        { from: "code/app/.git/HEAD", to: "code/app/.git/HEAD2" },
        "source-protected",
        "code/app/.git/HEAD",
      ],
      [{ from: "inbox/trip-link", to: "archive/trip" }, "source-symlink", "inbox/trip-link"],
    ];
    for (const [payload, code, path] of cases) {
      const blocked = await preview(payload);
      expect(blocked).toMatchObject({ state: "blocked", conflicts: [{ code, path }] });
      if (blocked.state !== "blocked") throw new Error("not blocked");
      expect(blocked.conflicts[0]!.message.length).toBeGreaterThan(0);
      expect(JSON.stringify(blocked)).not.toContain(dir);
    }
    expect(await homeState()).toEqual(before);
  });

  test("names the `.nido` or `.git` a blocked move would write to", async () => {
    const cases: [object, { name: string; ownName: boolean }][] = [
      [
        { from: "trip", to: ".nido/trip" },
        { name: ".nido", ownName: false },
      ],
      [
        { from: "trip", to: "code/app/.git/trip" },
        { name: ".git", ownName: false },
      ],
      [
        { from: "trip", to: ".GIT" },
        { name: ".GIT", ownName: true },
      ],
    ];
    for (const [payload, protectedName] of cases) {
      expect(await preview(payload)).toMatchObject({
        state: "blocked",
        conflicts: [{ code: "target-protected", protectedName }],
      });
    }
    // An item in `.nido` or a `.git` is blocked as itself, with no name to point at.
    for (const payload of [
      { from: ".nido", to: "archive/state" },
      { from: "code/app/.git/HEAD", to: "code/app/.git/HEAD2" },
      { from: "code/app/.git", to: "archive/.git" },
    ]) {
      const inside = await preview(payload);
      if (inside.state !== "blocked") throw new Error("not blocked");
      expect(inside.conflicts).toEqual([expect.objectContaining({ code: "source-protected" })]);
      expect(inside.conflicts[0]).not.toHaveProperty("protectedName");
    }
  });

  test("says when Core's plan fails, without naming the Home", async () => {
    const failures: [unknown, { code: string; message?: string }][] = [
      [
        new ContentInspectError("not-found", `Missing: "${join(nest.path, "trip", "plan.md")}"`),
        { code: "not-found", message: `Missing: "${join("trip", "plan.md")}"` },
      ],
      [new Error(`Broke at ${nest.path}`), { code: "internal-error" }],
    ];
    for (const [thrown, error] of failures) {
      await app.close();
      app = createBareRoutesApp();
      await registerMoveRoutes(app, {
        homePath,
        previews: createMovePreviews(),
        movingNests: new Set(),
        idMaps: { forget() {} },
        plan: async () => {
          throw thrown;
        },
      });
      const failed = await preview({ from: "trip", to: "archive/trip" });
      expect(failed).toEqual({
        id: expect.any(String),
        from: "trip",
        to: "archive/trip",
        state: "failed",
        error,
      });
    }
  });

  test("refuses a path that leaves the Nest, and a request without both paths", async () => {
    for (const payload of [
      { from: "../elsewhere", to: "archive/x" },
      { from: "trip", to: "../../elsewhere" },
      { from: "trip", to: "archive/trip", leaveLinksIn: ["../elsewhere"] },
    ]) {
      const response = await startMove(payload);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "outside-root" } });
      expect(response.body).not.toContain(dir);
    }
    const missing = await startMove({ from: "trip" });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({ error: { code: "invalid-request" } });
  });

  test("is 404 for an unknown Nest", async () => {
    const response = await startMove({ from: "trip", to: "archive/trip" }, "no-such-nest");
    expect(response.statusCode).toBe(404);
    expect(response.json<unknown>()).toEqual({ error: { code: "nest-not-found" } });
  });

  test("refuses a host that isn't local", async () => {
    const response = await startMove({ from: "trip", to: "archive/trip" }, nest.id, {
      host: "evil.example",
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
  });
});

describe("GET /v1/nests/:nestId/moves/:id", () => {
  test("is 404, the same way, for an unknown ID and for another Nest's", async () => {
    const ready = await preview({ from: "trip", to: "archive/trip" });
    for (const response of [
      await getMove(createId()),
      await getMove(ready.id, otherNest.id),
      await getEdits(ready.id, "inbox/kept.md", otherNest.id),
    ]) {
      expect(response.statusCode).toBe(404);
      expect(response.json<unknown>()).toEqual({ error: { code: "move-not-found" } });
    }
    const unknownNest = await getMove(ready.id, "no-such-nest");
    expect(unknownNest.statusCode).toBe(404);
    expect(unknownNest.json<unknown>()).toEqual({ error: { code: "nest-not-found" } });
  });

  test("has no edits to show for a blocked preview", async () => {
    const blocked = await preview({ from: "trip", to: "inbox" });
    const response = await getEdits(blocked.id, "inbox/kept.md");
    expect(response.statusCode).toBe(409);
    expect(response.json<unknown>()).toEqual({ error: { code: "move-not-ready" } });
  });

  test("refuses a host that isn't local", async () => {
    const ready = await preview({ from: "trip", to: "archive/trip" });
    const response = await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/moves/${ready.id}`,
      headers: { host: "evil.example" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
  });
});

describe("POST /v1/nests/:nestId/moves/:id/run", () => {
  test("moves the files and edits the links the preview showed, and nothing else", async () => {
    const ready = await preview({ from: "trip", to: "archive/trip" });
    const edits = await getEdits(ready.id, "inbox/trip-links.md");
    const before = await homeState();

    const started = await runMove(ready.id);
    expect(started.statusCode).toBe(202);
    expect(started.json<unknown>()).toEqual({ id: ready.id });
    const done = await finished(ready.id);
    expect(done).toEqual({
      id: ready.id,
      from: "trip",
      to: "archive/trip",
      state: "complete",
      links: { links: "3 updated in 2 files", unfixed: [] },
    });

    // Moved as is, and the files the preview listed hold its edits.
    expect(await readFile(join(nest.path, "archive/trip/plan.md"), "utf8")).toBe(
      TRIP["trip/plan.md"],
    );
    expect(await readFile(join(nest.path, "archive/trip/notes.md"), "utf8")).toBe(
      TRIP["trip/notes.md"],
    );
    const afterEdits = edits.json<MovePreviewEdits>().edits.map((edit) => edit.after);
    expect(await readFile(join(nest.path, "inbox/trip-links.md"), "utf8")).toBe(
      `${afterEdits.join("\n")}\n`,
    );
    expect(await readFile(join(nest.path, "inbox/kept.md"), "utf8")).toBe(
      "[[archive/trip/plan]]\n",
    );
    // Nothing else changed, outside Nido's own records.
    const changed = (state: Record<string, string>) =>
      Object.keys(state).filter((path) => !path.includes(`${join(nest.path, ".nido")}`));
    const after = await homeState();
    const moved = ["trip", "archive/trip", "inbox/trip-links.md", "inbox/kept.md"].map((path) =>
      join(nest.path, path),
    );
    const outside = (path: string) =>
      !moved.some((top) => path === top || path.startsWith(`${top}${sep}`));
    expect(
      changed(after)
        .filter(outside)
        .filter((path) => after[path] !== before[path])
        .sort(),
    ).toEqual([nest.path, join(nest.path, "archive"), join(nest.path, "inbox")]);
    expect(
      changed(before)
        .filter(outside)
        .filter((path) => !(path in after)),
    ).toEqual([]);

    // The audit says the API approved it.
    const audit = JSON.parse(
      await readFile(join(nest.path, ".nido/audit/transfers", `${ready.id}.json`), "utf8"),
    );
    expect(audit).toMatchObject({ id: ready.id, authority: "local-api" });
  });

  describe("onto a name that exists", () => {
    beforeEach(async () => {
      await mkdir(join(nest.path, "archive/trip"), { recursive: true });
      await writeFile(join(nest.path, "archive/trip/old.md"), "old\n");
    });

    test("is blocked by `target-exists` without a choice, and writes nothing", async () => {
      const before = await homeState();
      const blocked = await preview({ from: "trip", to: "archive/trip" });
      expect(blocked).toMatchObject({
        state: "blocked",
        conflicts: [{ code: "target-exists", path: "archive/trip" }],
      });
      expect(await homeState()).toEqual(before);
    });

    test("follows the Duplicate names setting's Keep both without a choice", async () => {
      await updateSettings(homePath, { set: { "files.duplicateNames": "keep-both" } });
      const ready = await preview({ from: "trip", to: "archive/trip" });
      expect(ready).toMatchObject({ state: "ready", to: "archive/trip (2)" });
      await runMove(ready.id);
      expect(await finished(ready.id)).toMatchObject({ state: "complete", to: "archive/trip (2)" });
      expect(await readFile(join(nest.path, "archive/trip/old.md"), "utf8")).toBe("old\n");
    });

    test("still blocks a rename onto a taken name under Keep both", async () => {
      await updateSettings(homePath, { set: { "files.duplicateNames": "keep-both" } });
      await mkdir(join(nest.path, "voyage"), { recursive: true });
      const before = await homeState();
      const blocked = await preview({ from: "trip", to: "voyage" });
      expect(blocked).toMatchObject({
        state: "blocked",
        conflicts: [{ code: "target-exists", path: "voyage" }],
      });
      expect(await homeState()).toEqual(before);
    });

    test("follows the Duplicate names setting's Replace without a choice", async () => {
      await updateSettings(homePath, { set: { "files.duplicateNames": "replace" } });
      const ready = await preview({ from: "trip", to: "archive/trip" });
      expect(ready).toMatchObject({ state: "ready", to: "archive/trip" });
      await runMove(ready.id);
      expect(await finished(ready.id)).toMatchObject({
        state: "complete",
        replaced: { name: "trip", kind: "container", path: "archive/trip" },
      });
      expect(await readdir(join(nest.path, "archive/trip"))).not.toContain("old.md");
      const trash = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/trash` });
      expect(JSON.stringify(trash.json())).toContain("archive/trip");
    });

    test("still blocks a rename onto a taken name under Replace", async () => {
      await updateSettings(homePath, { set: { "files.duplicateNames": "replace" } });
      await mkdir(join(nest.path, "voyage"), { recursive: true });
      const before = await homeState();
      const blocked = await preview({ from: "trip", to: "voyage" });
      expect(blocked).toMatchObject({
        state: "blocked",
        conflicts: [{ code: "target-exists", path: "voyage" }],
      });
      expect(await homeState()).toEqual(before);
    });

    test("keeps both, moving the item to “name (2)”", async () => {
      const ready = await preview({ from: "trip", to: "archive/trip", ifTaken: "keep-both" });
      expect(ready).toMatchObject({ state: "ready", to: "archive/trip (2)" });
      await runMove(ready.id);
      expect(await finished(ready.id)).toMatchObject({
        state: "complete",
        to: "archive/trip (2)",
      });
      expect(await readFile(join(nest.path, "archive/trip/old.md"), "utf8")).toBe("old\n");
      expect(await readFile(join(nest.path, "archive/trip (2)/notes.md"), "utf8")).toBe(
        TRIP["trip/notes.md"],
      );
    });

    test("replaces, moving the item there to trash", async () => {
      const ready = await preview({ from: "trip", to: "archive/trip", ifTaken: "replace" });
      expect(ready).toMatchObject({ state: "ready", to: "archive/trip" });
      await runMove(ready.id);
      expect(await finished(ready.id)).toMatchObject({
        state: "complete",
        replaced: { name: "trip", kind: "container", path: "archive/trip" },
      });
      expect(await readdir(join(nest.path, "archive/trip"))).toEqual(
        expect.arrayContaining(["notes.md", "plan.md"]),
      );
      const trash = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/trash` });
      expect(JSON.stringify(trash.json())).toContain("archive/trip");
    });

    test("names the replaced item still in the trash when the run is blocked", async () => {
      await app.close();
      app = createBareRoutesApp();
      const target = join(nest.path, "archive/trip");
      await registerMoveRoutes(app, {
        homePath,
        previews: createMovePreviews(),
        movingNests: new Set(),
        idMaps: { forget() {} },
        // Another app makes the folder again the moment it's free.
        execute: (plan, approval) =>
          executeContentTransfer(plan, approval, {
            fs: {
              ...nodeFileSystem,
              stat: async (path) => {
                if (path === target && !(await nodeFileSystem.stat(path))) {
                  await mkdir(target);
                }
                return nodeFileSystem.stat(path);
              },
            },
          }),
      });
      const ready = await preview({ from: "trip", to: "archive/trip", ifTaken: "replace" });
      await runMove(ready.id);
      expect(await finished(ready.id)).toMatchObject({
        state: "blocked",
        replaced: { name: "trip", kind: "container", path: "archive/trip" },
      });
    });

    test("refuses a choice that isn't keep-both or replace", async () => {
      const answer = await startMove({ from: "trip", to: "archive/trip", ifTaken: "merge" });
      expect(answer.statusCode).toBe(400);
    });
  });

  test("is blocked by a file changed after the preview, and moves nothing", async () => {
    const ready = await preview({ from: "trip", to: "archive/trip" });
    await writeFile(join(nest.path, "inbox/kept.md"), "[[trip/plan]] and more\n");
    const before = withoutTickets(await homeState());

    expect((await runMove(ready.id)).statusCode).toBe(202);
    const blocked = await finished(ready.id);
    expect(blocked).toMatchObject({
      state: "blocked",
      conflicts: [{ code: "stale-links", reason: "links-changed", path: "inbox/kept.md" }],
    });
    expect(JSON.stringify(blocked)).not.toContain(dir);
    expect(withoutTickets(await homeState())).toEqual(before);
  });

  test("refuses a second run of the same move", async () => {
    const ready = await preview({ from: "trip", to: "archive/trip" });
    expect((await runMove(ready.id)).statusCode).toBe(202);
    await finished(ready.id);
    const again = await runMove(ready.id);
    expect(again.statusCode).toBe(409);
    expect(again.json<unknown>()).toEqual({ error: { code: "move-already-run" } });
  });

  test("runs one move at a time in a Nest, and says where the running one is", async () => {
    await writeFile(join(nest.path, "inbox/other.md"), "other\n");
    await writeFile(join(otherNest.path, "solo.md"), "solo\n");
    const wait = gate();
    const reached = gate();
    await appWithRun(wait.opened, reached.open);
    const first = await preview({ from: "trip", to: "archive/trip" });
    const second = await preview({ from: "inbox/other.md", to: "archive/other.md" });

    expect((await runMove(first.id)).statusCode).toBe(202);
    await reached.opened;
    expect(await getMove(first.id).then((r) => r.json<unknown>())).toMatchObject({
      state: "running",
      progress: { stage: "removing-source", entries: { total: 3, copied: 3, removed: 0 } },
    });
    const refused = await runMove(second.id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<unknown>()).toEqual({
      error: { code: "move-running", message: ANOTHER_MOVE_RUNNING },
    });
    expect(refused.json<{ error: { message: string } }>().error.message).toBe(
      "Unable to move: another move is running in this Nest.",
    );
    // Previews aren't held up.
    expect(await preview({ from: "inbox/other.md", to: "other.md" })).toMatchObject({
      state: "ready",
    });

    wait.open();
    expect(await finished(first.id)).toMatchObject({ state: "complete" });
    // The refused move can run once the first is done.
    expect((await runMove(second.id)).statusCode).toBe(202);
    expect(await finished(second.id)).toMatchObject({ state: "complete" });
  });

  test("delays uploads into the destination folder until the move finishes", async () => {
    const wait = gate();
    const reached = gate();
    await appWithRun(wait.opened, reached.open);
    const { id } = await preview({ from: "trip", to: "archive/trip" });
    expect((await runMove(id)).statusCode).toBe(202);
    await reached.opened;

    const part = (rest: string) => `--files\r\nContent-Disposition: form-data; ${rest}\r\n`;
    const upload = app
      .inject({
        method: "POST",
        url: `/v1/nests/${nest.id}/uploads`,
        headers: { "content-type": "multipart/form-data; boundary=files" },
        payload:
          part(`name="plan"\r\n\r\n${JSON.stringify({ folder: "archive/trip" })}`) +
          part('name="path"\r\n\r\nnew.txt') +
          part('name="file"; filename="new.txt"\r\n\r\nnew') +
          "--files--\r\n",
      })
      .then((answer) => answer.statusCode);
    await Bun.sleep(200);
    const during = await readdir(join(nest.path, "archive/trip"));
    wait.open();

    expect(await finished(id)).toMatchObject({ state: "complete" });
    expect(during.sort()).toEqual(["notes.md", "plan.md"]);
    expect(await upload).toBe(200);
    expect((await readdir(join(nest.path, "archive/trip"))).sort()).toEqual([
      "new.txt",
      "notes.md",
      "plan.md",
    ]);
  });

  test("refuses a preview that isn't ready, and a body other than the confirmation", async () => {
    const blocked = await preview({ from: "trip", to: "inbox" });
    const notReady = await runMove(blocked.id);
    expect(notReady.statusCode).toBe(409);
    expect(notReady.json<unknown>()).toEqual({ error: { code: "move-not-ready" } });

    const ready = await preview({ from: "trip", to: "archive/trip" });
    for (const payload of [{}, { confirmed: false }, { confirmed: "true" }]) {
      const response = await runMove(ready.id, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "invalid-request" } });
    }
    expect(await getMove(ready.id).then((r) => r.json<unknown>())).toMatchObject({
      state: "ready",
    });
  });

  test("is 404 for an unknown move, another Nest's and an unknown Nest, and 403 for a host that isn't local", async () => {
    const ready = await preview({ from: "trip", to: "archive/trip" });
    for (const response of [
      await runMove(createId()),
      await runMove(ready.id, undefined, otherNest.id),
    ]) {
      expect(response.statusCode).toBe(404);
      expect(response.json<unknown>()).toEqual({ error: { code: "move-not-found" } });
    }
    const unknownNest = await runMove(ready.id, undefined, "no-such-nest");
    expect(unknownNest.statusCode).toBe(404);
    expect(unknownNest.json<unknown>()).toEqual({ error: { code: "nest-not-found" } });

    const forbidden = await runMove(ready.id, undefined, nest.id, { host: "evil.example" });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toMatchObject({ error: { code: "forbidden-host" } });
    expect(await getMove(ready.id).then((r) => r.json<unknown>())).toMatchObject({
      state: "ready",
    });
  });
});
