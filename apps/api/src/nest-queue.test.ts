import { describe, expect, test } from "bun:test";
import { NestTurnError, type NestTurnSource, type withNestTurn } from "@nido/core";
import { NestQueue } from "./nest-queue.js";

/** Log when the task starts and let the test finish or fail it. */
function task(log: string[], name: string) {
  let end = () => {};
  let fail = (_error: Error) => {};
  const done = new Promise<string>((resolve, reject) => {
    end = () => resolve(name);
    fail = reject;
  });
  return {
    run: () => {
      log.push(name);
      return done;
    },
    end,
    fail: () => fail(new Error(name)),
  };
}

const turnOf = (turn: NestTurnSource) => (typeof turn === "function" ? turn() : turn);

/** Give the queue a chance to start every eligible task. */
const settle = () => new Promise((done) => setTimeout(done, 0));

describe("NestQueue", () => {
  test("runs moves in order and starts the next one even after a failure", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [one, two, three] = ["one", "two", "three"].map((name) => task(log, name));
    const first = queue.run("nest", one!.run, ["a"]);
    void queue.run("nest", two!.run, ["b"]);
    void queue.run("nest", three!.run, ["c"]);
    await settle();
    expect(log).toEqual(["one"]);
    one!.fail();
    await expect(first).rejects.toThrow("one");
    await settle();
    expect(log).toEqual(["one", "two"]);
    two!.end();
    await settle();
    expect(log).toEqual(["one", "two", "three"]);
  });

  test("starts a waiting move before later saves", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [before, move, after] = ["save before", "move", "save after"].map((name) =>
      task(log, name),
    );
    void queue.share("nest", before!.run);
    void queue.run("nest", move!.run, ["a"]);
    void queue.share("nest", after!.run);
    await settle();
    expect(log).toEqual(["save before"]);
    before!.end();
    await settle();
    expect(log).toEqual(["save before", "move"]);
    move!.end();
    await settle();
    expect(log).toEqual(["save before", "move", "save after"]);
  });

  test("places uploaded files before moving their folder", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [waiting, place] = ["move a", "place a/file"].map((name) => task(log, name));
    let upload: Promise<string> | undefined;
    const staged = queue.stage("nest", "a", async () => {
      log.push("upload into a");
      await settle();
      upload = queue.run("nest", place!.run, ["a/file"]);
      return upload;
    });
    await settle();
    void queue.run("nest", waiting!.run, ["a"]);
    await settle();
    await settle();
    expect(log).toEqual(["upload into a", "place a/file"]);
    place!.end();
    await staged;
    await settle();
    expect(log).toEqual(["upload into a", "place a/file", "move a"]);
  });

  test("calls a hint function at each scan, so a path a move ahead changed holds back an upload into it", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [rename, upload, title] = ["move shelf", "upload into rack/box", "title shelf/box"].map(
      (name) => task(log, name),
    );
    let box = "shelf/box";
    void queue.run("nest", rename!.run, ["shelf"]);
    void queue.stage("nest", "rack/box", upload!.run);
    void queue.run("nest", title!.run, () => [box]);
    await settle();
    expect(log).toEqual(["move shelf", "upload into rack/box"]);
    // The log has the move before the task ends, so the next scan sees the new path.
    box = "rack/box";
    rename!.end();
    await settle();
    expect(log).toEqual(["move shelf", "upload into rack/box"]);
    upload!.end();
    await settle();
    expect(log).toEqual(["move shelf", "upload into rack/box", "title shelf/box"]);
  });

  test("follows a stage's folder until it starts, then keeps the one it started with", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [rename, upload, later] = ["move shelf", "upload", "move rack"].map((name) =>
      task(log, name),
    );
    let folder = "shelf/box";
    let started = "";
    void queue.run("nest", rename!.run, ["shelf"]);
    void queue.stage(
      "nest",
      () => folder,
      (at) => {
        started = at;
        return upload!.run();
      },
    );
    await settle();
    expect(log).toEqual(["move shelf"]);
    folder = "rack/box";
    rename!.end();
    await settle();
    expect([log, started]).toEqual([["move shelf", "upload"], "rack/box"]);
    folder = "elsewhere";
    void queue.run("nest", later!.run, ["rack"]);
    await settle();
    expect(log).toEqual(["move shelf", "upload"]);
    upload!.end();
    await settle();
    expect(log.at(-1)).toBe("move rack");
  });

  test("runs moves in different Nests independently", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [one, two] = ["move in one", "move in two"].map((name) => task(log, name));
    void queue.run("one", one!.run, ["a"]);
    void queue.run("two", two!.run, ["a"]);
    await settle();
    expect(log).toEqual(["move in one", "move in two"]);
  });
});

describe("NestQueue when a turn can't be written down", () => {
  const full = () =>
    new NestTurnError("nest", Object.assign(new Error("no space left"), { code: "ENOSPC" }));

  /** Simulate a full disk for the first `failing` requests, or every request by default. */
  function onFullDisk(failing = Infinity): typeof withNestTurn {
    let asked = 0;
    return async (_root, turn, _options, run) => {
      asked += 1;
      if (asked <= failing) throw full();
      return run(turnOf(turn));
    };
  }

  test("changes still go ahead one at a time, in order", async () => {
    const queue = new NestQueue(async () => "nest", onFullDisk());
    const log: string[] = [];
    const [save, move, after] = ["save", "move", "save after"].map((name) => task(log, name));
    const saved = queue.share("nest", save!.run);
    void queue.run("nest", move!.run, ["a"]);
    void queue.share("nest", after!.run);
    await settle();
    expect(log).toEqual(["save"]);
    save!.end();
    expect(await saved).toBe("save");
    await settle();
    expect(log).toEqual(["save", "move"]);
    move!.end();
    await settle();
    expect(log).toEqual(["save", "move", "save after"]);
  });

  test("a change with a turn waits for one that has none", async () => {
    const queue = new NestQueue(async () => "nest", onFullDisk(1));
    const log: string[] = [];
    const [without, withTurn] = ["without", "with"].map((name) => task(log, name));
    void queue.run("nest", without!.run, ["a"]);
    void queue.run("nest", withTurn!.run, ["b"]);
    await settle();
    expect(log).toEqual(["without"]);
    without!.end();
    await settle();
    expect(log).toEqual(["without", "with"]);
  });

  test("a change without a turn doesn't wait for one that still waits for another program", async () => {
    let letGo = () => {};
    const otherProgram = new Promise<void>((done) => (letGo = done));
    let asked = 0;
    const queue = new NestQueue(
      async () => "nest",
      async (_root, turn, _options, run) => {
        asked += 1;
        if (asked === 1) await otherProgram;
        if (asked === 2) throw full();
        return run(turnOf(turn));
      },
    );
    const log: string[] = [];
    const [move, remove, save] = ["move", "delete", "save"].map((name) => task(log, name));
    void queue.run("nest", move!.run, ["a"]);
    void queue.run("nest", remove!.run, ["b"]);
    void queue.share("nest", save!.run);
    await settle();
    expect(log).toEqual(["delete"]);
    remove!.end();
    await settle();
    expect(log).toEqual(["delete", "save"]);
    letGo();
    await settle();
    expect(log).toEqual(["delete", "save"]);
    save!.end();
    await settle();
    expect(log).toEqual(["delete", "save", "move"]);
  });

  test("an upload whose folder a move without a turn renames asks for its turn again", async () => {
    const granted: unknown[] = [];
    let asked = 0;
    const queue = new NestQueue(
      async () => "nest",
      async (_root, turn, _options, run) => {
        asked += 1;
        if (asked === 1) throw full();
        granted.push(turnOf(turn));
        return run(turnOf(turn));
      },
    );
    const log: string[] = [];
    const [rename, upload] = ["move shelf", "upload"].map((name) => task(log, name));
    let folder = "shelf/box";
    void queue.run("nest", rename!.run, ["shelf"]);
    void queue.stage(
      "nest",
      () => folder,
      (at) => {
        log.push(at);
        return upload!.run();
      },
    );
    await settle();
    expect(log).toEqual(["move shelf"]);
    folder = "rack/box";
    rename!.end();
    await settle();
    expect(log).toEqual(["move shelf", "rack/box", "upload"]);
    expect(granted).toEqual([
      { kind: "receive", folder: "shelf/box" },
      { kind: "receive", folder: "rack/box" },
    ]);
  });

  test("an error of the change itself never runs it twice", async () => {
    const queue = new NestQueue(async () => "nest", onFullDisk(0));
    let runs = 0;
    const change = queue.run("nest", async () => {
      runs += 1;
      throw full();
    });
    const error = await change.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(NestTurnError);
    expect(runs).toBe(1);
  });
});

describe("NestQueue's places for reads", () => {
  test("holding one takes no ticket, but keeps this queue's moves waiting", async () => {
    let tickets = 0;
    const queue = new NestQueue(
      async () => "nest",
      async (_root, turn, _options, run) => {
        tickets += 1;
        return run(turnOf(turn));
      },
    );
    const release = await queue.hold("nest");
    expect(tickets).toBe(0);
    const log: string[] = [];
    void queue.run("nest", async () => log.push("move"), ["a"]);
    await settle();
    expect([tickets, log]).toEqual([1, []]);
    release();
    await settle();
    expect(log).toEqual(["move"]);
  });

  test("a task knows it's inside its Nest's queue when Core gave it the turn", async () => {
    const queue = new NestQueue(
      async () => "nest",
      async (_root, turn, _options, run) => run(turnOf(turn)),
    );
    const inside = await queue.share("one", async () => [queue.inside("one"), queue.inside("two")]);
    expect([inside, queue.inside("one")]).toEqual([[true, false], false]);
  });
});
