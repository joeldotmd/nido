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

  test("runs saves concurrently and waits for both before starting a move", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [one, two, move] = ["save one", "save two", "move"].map((name) => task(log, name));
    void queue.share("nest", one!.run);
    void queue.share("nest", two!.run);
    void queue.run("nest", move!.run, ["a"]);
    await settle();
    expect(log).toEqual(["save one", "save two"]);
    one!.end();
    await settle();
    expect(log).toEqual(["save one", "save two"]);
    two!.end();
    await settle();
    expect(log).toEqual(["save one", "save two", "move"]);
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

  test("allows an upload and a move in unrelated folders to run together", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [upload, elsewhere, save] = ["upload into a/b", "move c", "save"].map((name) =>
      task(log, name),
    );
    void queue.stage("nest", "a/b", upload!.run);
    void queue.run("nest", elsewhere!.run, ["c"]);
    await settle();
    expect(log).toEqual(["upload into a/b", "move c"]);
    elsewhere!.end();
    void queue.share("nest", save!.run);
    await settle();
    expect(log).toEqual(["upload into a/b", "move c", "save"]);
  });

  test("delays moves of the upload folder and its ancestors but lets a sibling move proceed", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const names = ["upload into a/b", "move a/b", "move a", "move a/bc", "save"];
    const [upload, same, above, sibling, save] = names.map((name) => task(log, name));
    void queue.stage("nest", "a/b", upload!.run);
    void queue.run("nest", same!.run, ["a/b"]);
    void queue.run("nest", above!.run, ["a"]);
    void queue.run("nest", sibling!.run, ["a/bc"]);
    // Saves can still run while the move waits for the upload.
    void queue.share("nest", save!.run);
    await settle();
    expect(log).toEqual(["upload into a/b", "move a/bc"]);
    sibling!.end();
    await settle();
    expect(log).toEqual(["upload into a/b", "move a/bc", "save"]);
    save!.end();
    upload!.end();
    await settle();
    expect(log).toEqual(["upload into a/b", "move a/bc", "save", "move a/b"]);
    same!.end();
    await settle();
    expect(log.at(-1)).toBe("move a");
  });

  test("delays an upload while its parent folder moves", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [move, upload, other] = ["move a", "upload into a/b", "upload into c"].map((name) =>
      task(log, name),
    );
    void queue.run("nest", move!.run, ["a"]);
    void queue.stage("nest", "a/b", upload!.run);
    void queue.stage("nest", "c", other!.run);
    await settle();
    expect(log).toEqual(["move a", "upload into c"]);
    move!.end();
    await settle();
    expect(log).toEqual(["move a", "upload into c", "upload into a/b"]);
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

  test("waits for uploads when the move targets the Nest root or omits its paths", async () => {
    const queue = new NestQueue();
    const log: string[] = [];
    const [upload, unknown, top] = ["upload into x", "move anything", "move ."].map((name) =>
      task(log, name),
    );
    void queue.stage("nest", "x", upload!.run);
    void queue.run("nest", unknown!.run);
    void queue.run("nest", top!.run, ["."]);
    await settle();
    expect(log).toEqual(["upload into x"]);
    upload!.end();
    await settle();
    expect(log).toEqual(["upload into x", "move anything"]);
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
