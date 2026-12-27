import { describe, expect, test } from "bun:test";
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
