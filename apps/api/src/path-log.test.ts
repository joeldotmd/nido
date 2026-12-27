import { describe, expect, test } from "bun:test";
import { NestQueue } from "./nest-queue.js";
import { PathLog, PathLogError, READ_TRIES, type PathChange } from "./path-log.js";

/** A promise the test resolves by calling `release`. */
function held<T = void>() {
  let release: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => (release = done));
  return { promise, release };
}

const tick = () => new Promise((done) => setTimeout(done, 0));

/** Record `changes` only when the task succeeds. */
const logs = (...changes: PathChange[]) => ({
  after: () => {},
  changes: () => changes,
  failed: () => [],
});

/** Record all the changes from a single completed task. */
function change(log: PathLog, nestId: string, ...changes: PathChange[]) {
  return log.during(nestId, async () => {}, logs(...changes));
}

const moved = (from: string, to: string): PathChange => ({ kind: "moved", from, to });

/** Return the refusal code from `follow`, or null if it succeeds. */
function refusal(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof PathLogError) return error.code;
    throw error;
  }
}

describe("PathLog", () => {
  test("includes the API start ID and the Nest's count in each label", async () => {
    const log = new PathLog();
    expect(log.label("a")).toBe(`${log.start}.0`);
    const done = await log.during("a", async () => "done", logs(moved("x", "y")));
    expect(done).toEqual({ value: "done", label: `${log.start}.1` });
    expect((await log.read("a", async () => "list")).label).toBe(`${log.start}.1`);
  });

  test("assigns a different ID each time the API starts", () => {
    expect(new PathLog().start).not.toBe(new PathLog().start);
  });

  test("keeps a count for each Nest", async () => {
    const log = new PathLog();
    await change(log, "b", moved("x", "y"));
    expect(log.label("a")).toBe(`${log.start}.0`);
    expect(log.label("b")).toBe(`${log.start}.1`);
    expect(log.follow("a", "x", `${log.start}.0`)).toBe("x");
  });

  test("gives each logged change its own count, and none to a task that changed no path", async () => {
    const log = new PathLog();
    await change(log, "a", { kind: "gone", paths: ["t"] }, moved("x", "t"));
    expect(log.label("a")).toBe(`${log.start}.2`);
    await change(log, "a");
    expect(log.label("a")).toBe(`${log.start}.2`);
  });

  test("doesn't wait for a running change, and labels the answer with the count from before", async () => {
    const log = new PathLog();
    const rename = held();
    const move = log.during("a", () => rename.promise, logs(moved("untitled", "keep-me")));
    const read = await log.read("a", async () => "untitled");
    expect(read).toEqual({ value: "untitled", label: `${log.start}.0` });
    rename.release();
    await move;
    // The change is logged after the read, so a row from it is followed.
    expect(log.follow("a", read.value, read.label)).toBe("keep-me");
  });

  test("reads again only when a change ended during the read", async () => {
    const log = new PathLog();
    const listing = held();
    let folder = "untitled";
    let reads = 0;
    const read = log.read("a", async () => {
      reads += 1;
      const seen = folder;
      if (reads === 1) await listing.promise;
      return seen;
    });
    await tick();
    await log.during(
      "a",
      async () => {
        folder = "keep-me";
      },
      logs(moved("untitled", "keep-me")),
    );
    listing.release();
    expect(await read).toEqual({ value: "keep-me", label: `${log.start}.1` });
    expect(reads).toBe(2);
  });

  test("a change that starts during a read and is still running doesn't make it read again", async () => {
    const log = new PathLog();
    const listing = held();
    let reads = 0;
    const read = log.read("a", async () => {
      reads += 1;
      await listing.promise;
      return "list";
    });
    await tick();
    const rename = held();
    const move = log.during("a", () => rename.promise, logs(moved("x", "y")));
    listing.release();
    expect(await read).toEqual({ value: "list", label: `${log.start}.0` });
    expect(reads).toBe(1);
    rename.release();
    await move;
  });

  test("waits for a running change only when the read fails, then reads again", async () => {
    const log = new PathLog();
    const rename = held();
    const move = log.during("a", () => rename.promise, logs(moved("untitled", "keep-me")));
    let reads = 0;
    const read = log.read("a", async () => {
      reads += 1;
      if (reads === 1) throw new Error("not found");
      return "keep-me";
    });
    await tick();
    expect(reads).toBe(1);
    rename.release();
    await move;
    expect(await read).toEqual({ value: "keep-me", label: `${log.start}.1` });
  });

  test("a failed read with no change running fails, and a refusal is never retried", async () => {
    const log = new PathLog();
    await expect(log.read("a", async () => Promise.reject(new Error("not found")))).rejects.toThrow(
      "not found",
    );
    const rename = held();
    const move = log.during("a", () => rename.promise, logs());
    const refused = log.read("a", async () => log.follow("a", "x", "other.0"));
    await expect(refused).rejects.toBeInstanceOf(PathLogError);
    rename.release();
    await move;
  });

  test("a mark labels each Nest with its count and tells which Nests a change ended in", async () => {
    const log = new PathLog();
    await change(log, "b", moved("x", "y"));
    const rename = held();
    const move = log.during("b", () => rename.promise, logs(moved("y", "z")));
    const mark = log.mark();
    expect([mark.label("a"), mark.label("b")]).toEqual([`${log.start}.0`, `${log.start}.1`]);
    expect([mark.still("a"), mark.still("b"), mark.still()]).toEqual([true, true, true]);
    rename.release();
    await move;
    // Only Nest `b` finished a move after the mark. The reading for Nest `a` still applies.
    expect([mark.still("a"), mark.still("b"), mark.still()]).toEqual([true, false, false]);
    expect(mark.label("b")).toBe(`${log.start}.1`);
  });

  test("an open that a change ended during is closed and made again at the followed path", async () => {
    const log = new PathLog();
    const opened: string[] = [];
    const first = held();
    const open = log.openAt("a", { path: "x", seen: log.label("a") }, async ({ path, still }) => {
      opened.push(path);
      if (opened.length === 1) await first.promise;
      still();
      return path;
    });
    await tick();
    await change(log, "a", moved("x", "y"));
    first.release();
    expect(await open).toBe("y");
    expect(opened).toEqual(["x", "y"]);
  });

  test("clears caches before logging, and logs what a failed task says", async () => {
    const log = new PathLog();
    const seen: string[] = [];
    const failed = log.during(
      "a",
      async () => {
        expect(log.stamp("a") % 2).toBe(1);
        throw new Error("interrupted");
      },
      {
        after: () => seen.push(log.label("a")),
        changes: () => [],
        failed: () => [{ kind: "unsure", paths: ["x"] }],
      },
    );
    await expect(failed).rejects.toThrow("interrupted");
    expect(seen).toEqual([`${log.start}.0`]);
    expect(log.label("a")).toBe(`${log.start}.1`);
    expect(log.stamp("a") % 2).toBe(0);
  });

  test("logs nothing for a failed task that changed nothing", async () => {
    const log = new PathLog();
    const refused = log.during(
      "a",
      async () => {
        throw new Error("name taken");
      },
      logs(),
    );
    await expect(refused).rejects.toThrow("name taken");
    expect(log.label("a")).toBe(`${log.start}.0`);
    expect(log.stamp("a") % 2).toBe(0);
  });

  describe("follow", () => {
    test("returns the path as sent when there is no reading", async () => {
      const log = new PathLog();
      await change(log, "a", moved("x", "y"));
      expect(log.follow("a", "x", undefined)).toBe("x");
    });

    test("follows moves of the item and of folders above it, in order", async () => {
      const log = new PathLog();
      const read = log.label("a");
      await change(log, "a", moved("trip/untitled", "trip/plan"), moved("trip", "travel"));
      expect(log.follow("a", "trip/untitled", read)).toBe("travel/plan");
      expect(log.follow("a", "trip/untitled/notes.md", read)).toBe("travel/plan/notes.md");
      expect(log.follow("a", "trip/", read)).toBe("travel");
    });

    test("leaves a sibling whose name starts the same alone", async () => {
      const log = new PathLog();
      const read = log.label("a");
      await change(log, "a", moved("a/b", "a/z"));
      expect(log.follow("a", "a/bc", read)).toBe("a/bc");
      expect(log.follow("a", "a", read)).toBe("a");
    });

    test("applies only the changes after the reading", async () => {
      const log = new PathLog();
      await change(log, "a", moved("x", "y"));
      const read = log.label("a");
      await change(log, "a", moved("x", "z"));
      expect(log.follow("a", "x", read)).toBe("z");
    });

    test("refuses an item that went, or whose folder went, even when a new item took the path", async () => {
      const log = new PathLog();
      const read = log.label("a");
      await change(log, "a", { kind: "gone", paths: ["trip/plan"] });
      expect(refusal(() => log.follow("a", "trip/plan", read))).toBe("item-gone");
      expect(refusal(() => log.follow("a", "trip/plan/a.md", read))).toBe("item-gone");
      expect(log.follow("a", "trip", read)).toBe("trip");
      expect(log.follow("a", "trip/plan", log.label("a"))).toBe("trip/plan");
    });

    test("one gone entry holds many paths and counts once", async () => {
      const log = new PathLog({ cap: 2 });
      const read = log.label("a");
      const paths = Array.from({ length: 2000 }, (_, index) => `photos/${index}.png`);
      await change(log, "a", { kind: "gone", paths });
      expect(log.label("a")).toBe(`${log.start}.1`);
      expect(refusal(() => log.follow("a", "photos/1999.png", read))).toBe("item-gone");
      expect(log.follow("a", "photos/new.png", read)).toBe("photos/new.png");
    });

    test("refuses a path on or below an unsure change, and leaves the folder above alone", async () => {
      const log = new PathLog();
      const read = log.label("a");
      await change(log, "a", { kind: "unsure", paths: ["trip/plan"] });
      expect(refusal(() => log.follow("a", "trip/plan", read))).toBe("reading-stale");
      expect(refusal(() => log.follow("a", "trip/plan/a.md", read))).toBe("reading-stale");
      expect(log.follow("a", "trip", read)).toBe("trip");
    });

    test("refuses a reading from another start, a count never given, or a malformed one", async () => {
      const log = new PathLog();
      const old = new PathLog().label("a");
      expect(refusal(() => log.follow("a", "x", old))).toBe("reading-stale");
      expect(refusal(() => log.follow("a", "x", `${log.start}.1`))).toBe("reading-stale");
      expect(refusal(() => log.follow("a", "x", `${log.start}.01`))).toBe("reading-stale");
      expect(refusal(() => log.follow("a", "x", "nonsense"))).toBe("reading-stale");
    });

    test("refuses a reading older than the changes it keeps", async () => {
      const log = new PathLog({ cap: 3 });
      const first = log.label("a");
      await change(log, "a", moved("a", "b"), moved("b", "c"), moved("c", "d"));
      expect(log.follow("a", "a", first)).toBe("d");
      const second = log.label("a");
      await change(log, "a", moved("d", "e"));
      expect(refusal(() => log.follow("a", "a", first))).toBe("reading-stale");
      expect(log.follow("a", "d", second)).toBe("e");
    });
  });
});

/**
 * Queue a move on every read attempt. Once the read holds a shared slot, the move must wait. Fail
 * after 10 attempts so a retry loop can’t hang the test.
 */
function busyLog() {
  const queue = new NestQueue();
  const log = new PathLog({ queue });
  let tries = 0;
  const changes: Promise<unknown>[] = [];
  const read = (nestId: string) => async () => {
    tries += 1;
    if (tries > 10) throw new Error("The read never ends");
    const count = log.label(nestId);
    changes.push(queue.run(nestId, () => change(log, nestId, moved(`x${tries}`, `y${tries}`))));
    await new Promise((done) => setTimeout(done, 5));
    return count;
  };
  return { queue, log, read, tries: () => tries, changes };
}

describe("Reads during repeated path changes", () => {
  test("finishes the queued read with the count from the start of that attempt", async () => {
    const { log, read, tries, changes } = busyLog();
    const { value: before, label } = await log.read("a", read("a"));
    // The read can make more attempts while it waits for a shared slot.
    expect(tries()).toBeGreaterThan(READ_TRIES);
    // Read under the label it's sent with: no change ended between them.
    expect(label).toBe(before);
    await Promise.all(changes);
    expect(log.follow("a", `x${READ_TRIES + 1}`, label)).toBe(`y${READ_TRIES + 1}`);
  });

  test("answers before a long change ends that it would otherwise wait for in the queue", async () => {
    // Queue a long move after three short changes interrupt the first three attempts. The read can
    // finish while the long move runs because only a completed change forces a retry.
    const queue = new NestQueue();
    const log = new PathLog({ queue });
    const long = held();
    let longMove: Promise<unknown> = Promise.resolve();
    let tries = 0;
    const read = log.read("a", async () => {
      tries += 1;
      const count = log.label("a");
      if (tries <= READ_TRIES) {
        const short = queue.run("a", () => change(log, "a", moved(`x${tries}`, `y${tries}`)));
        if (tries === READ_TRIES) {
          longMove = queue.run("a", () => log.during("a", () => long.promise, logs()));
        }
        await short;
      }
      return count;
    });
    const answer = await Promise.race([read, Bun.sleep(1000).then(() => "waited")]);
    expect(answer).toMatchObject({ value: log.label("a") });
    // The read already finished, so it must release the slot as soon as the long move ends.
    long.release();
    await longMove;
    const after = queue.run("a", async () => "ran");
    expect(await Promise.race([after, Bun.sleep(1000).then(() => "blocked")])).toBe("ran");
  });

  test("gives the place back when the read fails while waiting for it", async () => {
    const queue = new NestQueue();
    const log = new PathLog({ queue });
    let tries = 0;
    const read = log.read("a", async () => {
      tries += 1;
      if (tries <= READ_TRIES) {
        await queue.run("a", () => change(log, "a", moved(`x${tries}`, `y${tries}`)));
        return tries;
      }
      // Simulate a disk error while the read is waiting for a slot and no change is running.
      throw new Error("unreadable");
    });
    await expect(read).rejects.toThrow("unreadable");
    const after = queue.run("a", async () => "ran");
    expect(await Promise.race([after, Bun.sleep(1000).then(() => "blocked")])).toBe("ran");
  });

  test("releases the queue slot as soon as the stream opens", async () => {
    const { queue, log, read } = busyLog();
    const sent = await log.openAt("a", { path: "x" }, async ({ label, still }) => {
      await read("a")();
      still();
      // Sending: a change runs while the bytes go out.
      await queue.run("a", () => change(log, "a", moved("p", "q")));
      return label;
    });
    expect(typeof sent).toBe("string");
  });

  test("finishes the final read inside the current task without queuing another task", async () => {
    const queue = new NestQueue();
    const log = new PathLog({ queue });
    let tries = 0;
    const answer = await queue.share("a", async () => {
      // A move waits behind this task, so a new place in the queue would never come.
      const waiting = queue.run("a", async () => {});
      const read = await log.read("a", async () => {
        tries += 1;
        // A change that doesn't go through the queue, during each of the first tries.
        if (tries <= READ_TRIES) await change(log, "a", moved(`x${tries}`, `y${tries}`));
        return tries;
      });
      return { read, waiting };
    });
    expect(answer.read.value).toBe(READ_TRIES + 1);
    await answer.waiting;
  });
});
