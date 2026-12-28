import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computerMark } from "../filesystem/computer-mark.js";
import { currentProcessIdentity } from "../filesystem/process-liveness.js";
import { createId } from "../utils/id.js";
import { nestChangesPath } from "./nest-turn-tickets.js";
import type { ChangeAhead, NestTurn } from "./nest-turn-types.js";
import { NestTurnError, takeNestTurn, withNestTurn, withNestTurns } from "./nest-turns.js";

let folder = "";
let nest = "";
const children: Bun.Subprocess[] = [];

async function makeNest(name: string): Promise<string> {
  const path = join(folder, name);
  await mkdir(join(path, ".nido"), { recursive: true });
  return path;
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "nido-nest-turns-"));
  nest = await makeNest("nest");
});

afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill();
    await child.exited;
  }
  await rm(folder, { recursive: true, force: true });
});

const move = (...paths: string[]): NestTurn => ({ kind: "alone", paths });
const what = { what: "change" } as const;

/** Run the script in a separate process so it can't share the parent's in-memory queue. */
function inChild(script: string, ...args: string[]) {
  const module = new URL("./nest-turns.ts", import.meta.url).href;
  const code = `
    const { takeNestTurn, withNestTurn, withNestTurns } = await import(${JSON.stringify(module)});
    const { readFile, writeFile } = await import("node:fs/promises");
    const args = process.argv.slice(1);
    ${script}
  `;
  const child = Bun.spawn([process.execPath, "-e", code, ...args], {
    stdout: "pipe",
    stderr: "inherit",
  });
  children.push(child);
  return child;
}

/** Wait until the child holds the turn. Closing stdin lets it release the turn normally. */
async function holdInChild(turn: NestTurn) {
  const module = new URL("./nest-turns.ts", import.meta.url).href;
  const code = `
    const { takeNestTurn } = await import(${JSON.stringify(module)});
    const held = await takeNestTurn(process.argv[1], JSON.parse(process.argv[2]), { what: "save" });
    console.log("held");
    for await (const _ of process.stdin) {}
    await held.release();
  `;
  const child = Bun.spawn([process.execPath, "-e", code, nest, JSON.stringify(turn)], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  children.push(child);
  const { value } = await child.stdout.getReader().read();
  expect(new TextDecoder().decode(value)).toContain("held");
  return child;
}

async function tickets(): Promise<string[]> {
  const names = await readdir(nestChangesPath(nest)).catch(() => []);
  return names.filter((name) => name !== ".gitignore");
}

/** Simulate a process that exited without removing its ticket. */
async function leaveTicket(text: string, state = "running"): Promise<string> {
  await mkdir(nestChangesPath(nest), { recursive: true });
  const path = join(nestChangesPath(nest), `000000000001-${createId()}.${state}.json`);
  await writeFile(path, text);
  return path;
}

const ticketJson = async (fields: object) =>
  JSON.stringify({
    version: 1,
    computer: await computerMark(),
    pid: process.pid,
    processStartedAt: "another start time",
    what: "change",
    turn: { kind: "alone" },
    ...fields,
  });

/** Whether `promise` settles within `ms`. */
const settles = (promise: Promise<unknown>, ms: number) =>
  Promise.race([
    promise.then(
      () => true,
      () => true,
    ),
    Bun.sleep(ms).then(() => false),
  ]);

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );

describe("turns between processes", () => {
  test("four writers change one counter and lose nothing", async () => {
    const counter = join(folder, "counter");
    await writeFile(counter, "0");
    const writers = [1, 2, 3, 4].map(() =>
      inChild(
        `for (let i = 0; i < 15; i += 1) {
          await withNestTurn(args[0], { kind: "alone", paths: ["a"] }, { what: "change" }, async () => {
            const now = Number(await readFile(args[1], "utf8"));
            await writeFile(args[1], String(now + 1));
          });
        }`,
        nest,
        counter,
      ),
    );
    for (const writer of writers) expect(await writer.exited).toBe(0);
    expect(await readFile(counter, "utf8")).toBe("60");
    expect(await tickets()).toEqual([]);
  }, 60_000);

  test("the next change starts when the one before is let go, and hears what it waits for", async () => {
    const child = await holdInChild(move("a"));
    const waits: ChangeAhead[] = [];
    const next = takeNestTurn(nest, move("b"), { ...what, onWait: (ahead) => waits.push(ahead) });
    expect(await settles(next, 300)).toBe(false);
    expect(waits).toEqual([{ what: "save", pid: child.pid }]);
    await child.stdin.end();
    await (await next).release();
    expect(await tickets()).toEqual([]);
  }, 20_000);

  test("the next change starts when the process before is killed", async () => {
    const child = await holdInChild(move("a"));
    const next = takeNestTurn(nest, move("b"), what);
    expect(await settles(next, 200)).toBe(false);
    child.kill("SIGKILL");
    await child.exited;
    await (await next).release();
    expect(await tickets()).toEqual([]);
  }, 20_000);

  test("an upload blocks a move of its folder, but not one elsewhere", async () => {
    const child = await holdInChild({ kind: "receive", folder: "a/b" });
    await (await takeNestTurn(nest, move("c"), what)).release();
    const above = takeNestTurn(nest, move("a"), what);
    expect(await settles(above, 300)).toBe(false);
    await child.stdin.end();
    await (await above).release();
  }, 20_000);

  test("changes between two Nests in both orders never block each other", async () => {
    const other = await makeNest("other");
    const script = `
      for (let i = 0; i < 10; i += 1) {
        const nests = args.map((nestRoot) => ({ nestRoot, turn: { kind: "alone", paths: ["a"] } }));
        await withNestTurns(nests, { what: "change" }, async () => {});
      }`;
    const there = inChild(script, nest, other);
    const back = inChild(script, other, nest);
    expect(await there.exited).toBe(0);
    expect(await back.exited).toBe(0);
  }, 60_000);
});

describe("paths that change while a change waits", () => {
  test("a move follows its path, and waits for another process's upload at the new one", async () => {
    let at = "shelf/box";
    const upload = await holdInChild({ kind: "receive", folder: "rack/box" });
    const rename = await takeNestTurn(nest, move("shelf"), what);
    const title = takeNestTurn(nest, () => move(at), what);
    expect(await settles(title, 200)).toBe(false);
    at = "rack/box";
    await rename.release();
    expect(await settles(title, 400)).toBe(false);
    upload.kill();
    const held = await title;
    expect(held.turn).toEqual(move("rack/box"));
    await held.release();
    expect(await tickets()).toEqual([]);
  }, 15_000);

  test("another process's upload waits for a move that now waits at its folder", async () => {
    let at = "shelf/box";
    const save = await holdInChild({ kind: "together" });
    const title = takeNestTurn(nest, () => move(at), what);
    expect(await settles(title, 200)).toBe(false);
    at = "rack/box";
    await Bun.sleep(600);
    const child = inChild(
      `await withNestTurn(args[0], { kind: "receive", folder: "rack/box" }, { what: "upload" }, async () => {});`,
      nest,
    );
    expect(await settles(child.exited, 1500)).toBe(false);
    save.kill();
    await (await title).release();
    expect(await child.exited).toBe(0);
    expect(await tickets()).toEqual([]);
  }, 15_000);

  test("an upload keeps the folder it started with, for other processes too", async () => {
    let folder = "shelf/box";
    const rename = await takeNestTurn(nest, move("shelf"), what);
    const upload = takeNestTurn(nest, () => ({ kind: "receive", folder }), { what: "upload" });
    expect(await settles(upload, 200)).toBe(false);
    folder = "rack/box";
    await rename.release();
    const held = await upload;
    expect(held.turn).toEqual({ kind: "receive", folder: "rack/box" });
    folder = "elsewhere";
    const child = inChild(
      `await withNestTurn(args[0], { kind: "alone", paths: ["rack"] }, { what: "change" }, async () => {});`,
      nest,
    );
    expect(await settles(child.exited, 1500)).toBe(false);
    await held.release();
    expect(await child.exited).toBe(0);
  }, 15_000);
});

describe("tickets left behind", () => {
  test("one with a reused process ID is removed", async () => {
    const path = await leaveTicket(await ticketJson({}));
    await (await takeNestTurn(nest, move("a"), what)).release();
    expect(await Bun.file(path).exists()).toBe(false);
  });

  test("one of this process that nothing holds anymore is removed", async () => {
    const { startedAt } = await currentProcessIdentity();
    await leaveTicket(await ticketJson({ processStartedAt: startedAt }));
    await (await takeNestTurn(nest, move("a"), what)).release();
    expect(await tickets()).toEqual([]);
  });

  test("one cut off halfway holds while it's new, then is removed", async () => {
    const path = await leaveTicket('{"version":1,"comp');
    const next = takeNestTurn(nest, move("a"), what);
    expect(await settles(next, 300)).toBe(false);
    const old = new Date(Date.now() - 60_000);
    await utimes(path, old, old);
    await (await next).release();
    expect(await tickets()).toEqual([]);
  });

  test("one from another computer is ignored and stays", async () => {
    const path = await leaveTicket(await ticketJson({ computer: "another computer" }));
    await (await takeNestTurn(nest, move("a"), what)).release();
    expect(await Bun.file(path).exists()).toBe(true);
  });

  test("one with a kind and word from a newer version still holds, and its text isn't passed on", async () => {
    const { startedAt } = await currentProcessIdentity();
    const child = await holdInChild({ kind: "together" });
    const [name = ""] = await tickets();
    const path = join(nestChangesPath(nest), name);
    const ticket: object = JSON.parse(await readFile(path, "utf8"));
    expect(ticket).not.toMatchObject({ processStartedAt: startedAt });
    await writeFile(
      path,
      JSON.stringify({ ...ticket, version: 2, what: "x", turn: { kind: "y" } }),
    );
    const waits: ChangeAhead[] = [];
    const next = takeNestTurn(
      nest,
      { kind: "together" },
      { ...what, onWait: (ahead) => waits.push(ahead) },
    );
    expect(await settles(next, 300)).toBe(false);
    expect(waits).toEqual([{ what: null, pid: child.pid }]);
    await child.stdin.end();
    await (await next).release();
  }, 20_000);
});

describe("turns in one process", () => {
  test("changes asked for at once start in that order", async () => {
    const started: number[] = [];
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        withNestTurn(
          nest,
          index % 3 === 0 ? move("a") : { kind: "together" },
          what,
          async () => void started.push(index),
        ),
      ),
    );
    expect(started).toEqual(Array.from({ length: 12 }, (_, index) => index));
    expect(await tickets()).toEqual([]);
  });

  test("a wait that its signal ends leaves no ticket and blocks nobody", async () => {
    const held = await takeNestTurn(nest, { kind: "together" }, what);
    const stop = new AbortController();
    const waiting = takeNestTurn(nest, move("a"), { ...what, signal: stop.signal });
    expect(await settles(waiting, 150)).toBe(false);
    expect(await tickets()).toHaveLength(2);
    stop.abort(new Error("stopped"));
    expect(await reasonOf(waiting)).toEqual(new Error("stopped"));
    expect(await tickets()).toHaveLength(1);
    await (await takeNestTurn(nest, { kind: "together" }, what)).release();
    await held.release();
  });

  test("a wait cancelled while tickets are being written always ends", async () => {
    for (let round = 0; round < 60; round++) {
      const first = takeNestTurn(nest, { kind: "together" }, what);
      await Bun.sleep(round % 4);
      const stop = new AbortController();
      const second = takeNestTurn(nest, { kind: "together" }, { ...what, signal: stop.signal });
      stop.abort(new Error("cancelled"));
      expect(await settles(second, 2000)).toBe(true);
      expect(await reasonOf(second)).toMatchObject({ message: "cancelled" });
      await (await first).release();
    }
    expect(await tickets()).toEqual([]);
  }, 30_000);

  test("a waiting ticket that something else deletes is written again", async () => {
    const held = await takeNestTurn(nest, move("a"), what);
    const waiting = takeNestTurn(nest, move("b"), what);
    expect(await settles(waiting, 150)).toBe(false);
    for (const name of await tickets()) {
      if (name.includes("waiting")) await rm(join(nestChangesPath(nest), name));
    }
    await held.release();
    await (await waiting).release();
  });

  test("a second turn inside the first throws", async () => {
    const second = (turn: NestTurn, root = nest) => withNestTurn(root, turn, what, async () => {});
    const other = await makeNest("other");
    const refused = new Error("Unable to start a change inside another one.");
    await withNestTurn(nest, move("a"), what, async () => {
      expect(await reasonOf(second(move("b")))).toEqual(refused);
      expect(await reasonOf(second(move("b"), other))).toEqual(refused);
    });
    await withNestTurn(nest, { kind: "receive", folder: "a" }, what, async () => {
      expect(await reasonOf(second(move("b")))).toEqual(refused);
      expect(await reasonOf(second({ kind: "alone" }))).toEqual(refused);
      await second(move("a/file"));
    });
  });

  test("an upload places its files before a waiting move of its folder", async () => {
    const order: string[] = [];
    let moved: Promise<void> | undefined;
    const received = Promise.withResolvers<void>();
    const upload = withNestTurn(nest, { kind: "receive", folder: "a" }, what, async () => {
      await received.promise;
      await withNestTurn(nest, move("a/file"), what, async () => void order.push("place"));
    });
    moved = withNestTurn(nest, move("a"), what, async () => void order.push("move"));
    expect(await settles(moved, 150)).toBe(false);
    received.resolve();
    await Promise.all([upload, moved]);
    expect(order).toEqual(["place", "move"]);
  });

  test("a failed change gives its turn back", async () => {
    const failed = withNestTurn(nest, move("a"), what, () => Promise.reject(new Error("failed")));
    expect(await reasonOf(failed)).toEqual(new Error("failed"));
    expect(await tickets()).toEqual([]);
  });
});

describe("the ticket folder", () => {
  test("is made after an older Nest's catalog folder has moved", async () => {
    await mkdir(join(nest, ".nido", "reconciliation"));
    await writeFile(join(nest, ".nido", "reconciliation", "index.json"), "{}");
    await (await takeNestTurn(nest, move("a"), what)).release();
    expect(await readdir(join(nest, ".nido"))).toEqual(["catalog"]);
    expect((await readdir(join(nest, ".nido", "catalog"))).sort()).toEqual([
      "changes",
      "index.json",
    ]);
  });

  test("shows nothing new in a Nest under Git", async () => {
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-C", nest, ...args]).stdout.toString();
    git("init", "-q");
    await withNestTurn(nest, move("a"), what, async () => {
      expect(git("status", "--porcelain", "--untracked-files=all")).toBe("");
      expect(await tickets()).toHaveLength(1);
    });
  });

  // This test needs chmod to block writes. Root can still write, and Windows ignores these bits.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "that turns read-only keeps a waiting move behind another process's upload, then lets it fail",
    async () => {
      const upload = await holdInChild({ kind: "receive", folder: "a" });
      let waits = () => {};
      const waiting = new Promise<void>((done) => (waits = done));
      const moved = takeNestTurn(nest, move("a"), { ...what, onWait: () => waits() });
      await waiting;
      await chmod(nestChangesPath(nest), 0o555);
      try {
        const save = takeNestTurn(nest, { kind: "together" }, what);
        expect(await reasonOf(save)).toBeInstanceOf(NestTurnError);
        expect(await settles(moved, 400)).toBe(false);
        upload.kill();
        await upload.exited;
        expect(await settles(moved, 5000)).toBe(true);
        expect(await reasonOf(moved)).toBeInstanceOf(NestTurnError);
      } finally {
        await chmod(nestChangesPath(nest), 0o755);
      }
    },
    15_000,
  );

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "that is read-only while a change ends doesn't keep another process waiting afterwards",
    async () => {
      const held = await takeNestTurn(nest, move("a"), what);
      const child = inChild(
        `await withNestTurn(args[0], { kind: "alone" }, { what: "change" }, async () => {});`,
        nest,
      );
      while ((await tickets()).filter((name) => name.includes("waiting")).length === 0) {
        await Bun.sleep(10);
      }
      await chmod(nestChangesPath(nest), 0o555);
      try {
        await held.release();
      } finally {
        await chmod(nestChangesPath(nest), 0o755);
      }
      expect(await settles(child.exited, 6000)).toBe(true);
      expect(await child.exited).toBe(0);
    },
    15_000,
  );

  test("that can't be written fails the change with its own error before it starts", async () => {
    let ran = false;
    const change = () => withNestTurn(nest, move("a"), what, async () => void (ran = true));
    await rm(join(nest, ".nido"), { recursive: true });
    expect(await reasonOf(change())).toBeInstanceOf(NestTurnError);
    expect(ran).toBe(false);
  });

  // Root can bypass these permissions, and Windows doesn't enforce these mode bits.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "that isn't permitted keeps the file error's code",
    async () => {
      await chmod(join(nest, ".nido"), 0o555);
      try {
        const error = await reasonOf(takeNestTurn(nest, move("a"), what));
        expect(error).toBeInstanceOf(NestTurnError);
        expect(error).toMatchObject({ code: "EACCES" });
      } finally {
        await chmod(join(nest, ".nido"), 0o755);
      }
    },
  );
});
