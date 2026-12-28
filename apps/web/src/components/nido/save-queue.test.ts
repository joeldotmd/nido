import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SAVE_AFTER_PAUSE_MS,
  SAVE_AT_LEAST_EVERY_MS,
  PartialSave,
  RETRY_AFTER_MS,
  SaveQueue,
  SaveQueues,
  type SaveStart,
} from "./save-queue";

type Start = SaveStart & { text: string };

/** A save whose answers the test gives, one call at a time. */
function fakeSave() {
  const calls: { changes: string; start: Start; answer(start: Start): void; fail(): void }[] = [];
  const save = vi.fn(
    (changes: string, start: Start) =>
      new Promise<Start>((resolve, reject) => {
        calls.push({ changes, start, answer: resolve, fail: () => reject(new Error("offline")) });
      }),
  );
  return { save, calls };
}

const loaded: Start = { revision: "r1", text: "one" };

/** Lets the queue handle a save's answer. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SaveQueue", () => {
  it("saves 1s after the last change", () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.change("a");
    vi.advanceTimersByTime(600);
    queue.change("ab");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS - 1);
    expect(save).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(calls.map((call) => call.changes)).toEqual(["ab"]);
    expect(calls[0]?.start).toBe(loaded);
  });

  it("saves at least every 10s while changes keep coming", () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    for (let elapsed = 0; elapsed < SAVE_AT_LEAST_EVERY_MS; elapsed += 500) {
      queue.change(`at ${elapsed}`);
      vi.advanceTimersByTime(500);
    }

    expect(calls.map((call) => call.changes)).toEqual(["at 9500"]);
  });

  it("sends a change made during a save after its answer, from the start it was made on", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    queue.change("ab");
    vi.advanceTimersByTime(SAVE_AT_LEAST_EVERY_MS);
    expect(save).toHaveBeenCalledTimes(1);

    const saved = { revision: "r2", text: "a" };
    calls[0]?.answer(saved);
    await settle();

    // Its 1s had passed during the save, so it goes at once.
    expect(calls.map((call) => call.changes)).toEqual(["a", "ab"]);
    expect(calls[1]?.start).toBe(loaded);
    expect(queue.start).toBe(saved);
  });

  it("runs a write between saves: after the one on its way, with none starting meanwhile", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    const order: string[] = [];
    let finishWrite = () => {};

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls).toHaveLength(1);
    const written = queue.between(async () => {
      order.push("write");
      await new Promise<void>((done) => (finishWrite = done));
      return "titled";
    });
    await settle();
    // The save on its way comes first.
    expect(order).toEqual([]);

    calls[0]?.answer({ revision: "r2", text: "a" });
    await settle();
    expect(order).toEqual(["write"]);

    // A change made during the write waits for it, past its 1s and Ctrl/⌘+S.
    queue.change("ab");
    vi.advanceTimersByTime(SAVE_AT_LEAST_EVERY_MS);
    queue.saveNow();
    await settle();
    expect(calls).toHaveLength(1);

    finishWrite();
    expect(await written).toBe("titled");
    await settle();
    expect(calls.map((call) => call.changes)).toEqual(["a", "ab"]);
  });

  it("runs a write at once when nothing is saving, and saves a change after it on its own timing", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    const written = queue.between(async () => "titled");
    queue.change("a");
    expect(await written).toBe("titled");
    expect(calls).toHaveLength(0);
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls.map((call) => call.changes)).toEqual(["a"]);
  });

  it("starts saving again after a write that fails", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    queue.change("a");
    await expect(queue.between(() => Promise.reject(new Error("taken")))).rejects.toThrow("taken");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls.map((call) => call.changes)).toEqual(["a"]);
  });

  it("gives what's unsaved, also while a save sends it, and after it fails", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    expect(queue.unsaved).toBeNull();

    queue.change("a");
    expect(queue.unsaved).toEqual({ changes: "a", start: loaded });
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(queue.getState().sending).toBe(true);
    expect(queue.unsaved).toEqual({ changes: "a", start: loaded });
    // Nothing is forgotten while it's on its way.
    expect(queue.discard()).toBe(false);

    calls[0]?.fail();
    await settle();
    expect(queue.unsaved).toEqual({ changes: "a", start: loaded });
  });

  it("forgets what's unsaved on discard, and tries nothing again", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    calls[0]?.fail();
    await settle();
    expect(queue.getState()).toMatchObject({ status: "not-saved", waiting: true });

    expect(queue.discard()).toBe(true);
    expect(queue.unsaved).toBeNull();
    expect(queue.getState()).toMatchObject({ status: "saved", waiting: false, retryAt: null });
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS.at(-1)! * 2);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("sends a change made after a save's answer from the version it saved", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    const saved = { revision: "r2", text: "a" };
    calls[0]?.answer(saved);
    await settle();

    queue.change("ab");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls[1]?.start).toBe(saved);
  });

  it("sends a change made after a save's answer from an older start, when the view names it", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    calls[0]?.answer({ revision: "r2", text: "a" });
    await settle();

    // A view that hasn't taken the answer yet still makes its changes on the start before it.
    queue.change("ab", loaded);
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls[1]?.start).toBe(loaded);
  });

  it("sends a failed save's changes again from the start they were made on", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    queue.change("ab");
    calls[0]?.answer({ revision: "r2", text: "a" });
    await settle();
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls[1]?.start).toBe(loaded);
    calls[1]?.fail();
    await settle();

    queue.saveNow();
    expect(calls[2]?.changes).toBe("ab");
    expect(calls[2]?.start).toBe(loaded);
  });

  it("goes from Saved to Saving and back, and keeps the file's revision", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    const listener = vi.fn();
    queue.subscribe(listener);

    expect(queue.getState()).toMatchObject({ status: "saved", revision: "r1", waiting: false });

    queue.change("a");
    expect(queue.getState()).toMatchObject({ status: "saving", revision: "r1", waiting: true });

    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(queue.getState().status).toBe("saving");

    calls[0]?.answer({ revision: "r2", text: "a" });
    await settle();
    expect(queue.getState()).toMatchObject({ status: "saved", revision: "r2", waiting: false });
    expect(queue.start).toEqual({ revision: "r2", text: "a" });
    // Once for the change, once as it's sent (a failed save's toast says so), once for the answer.
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("keeps the changes of a failed save, shows Not saved, and sends them again on saveNow()", async () => {
    const { save, calls } = fakeSave();
    const onError = vi.fn();
    const queue = new SaveQueue(loaded, save, { onError });

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    calls[0]?.fail();
    await settle();

    expect(onError).toHaveBeenCalledWith(new Error("offline"));
    expect(queue.getState()).toMatchObject({ status: "not-saved", revision: "r1", waiting: true });

    queue.saveNow();
    expect(calls[1]?.changes).toBe("a");
    expect(calls[1]?.start).toBe(loaded);
    expect(queue.getState().status).toBe("not-saved");

    calls[1]?.answer({ revision: "r2", text: "a" });
    await settle();
    expect(queue.getState()).toMatchObject({ status: "saved", revision: "r2", waiting: false });
  });

  it("shows Not saved even when onError throws", async () => {
    const { save, calls } = fakeSave();
    const thrown = new Error("onError failed");
    const queue = new SaveQueue(loaded, save, {
      onError() {
        throw thrown;
      },
    });
    const listener = vi.fn();
    queue.subscribe(listener);

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    listener.mockClear();
    const rejected = new Promise((resolve) => process.once("unhandledRejection", resolve));
    calls[0]?.fail();
    await settle();

    expect(queue.getState()).toMatchObject({ status: "not-saved", revision: "r1", waiting: true });
    expect(listener).toHaveBeenCalled();
    await expect(rejected).resolves.toBe(thrown);
  });

  it("after a failed save, sends the next change on its own timing", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    calls[0]?.fail();
    await settle();

    queue.change("ab");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS - 1);
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(calls[1]?.changes).toBe("ab");
  });

  it("keeps a change made during a failed save, since it already holds the failed one", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    queue.change("ab");
    calls[0]?.fail();
    await settle();

    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls.map((call) => call.changes)).toEqual(["a", "ab"]);
  });

  it("saves at once on saveNow(), and right after the answer when a save is on its way", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.change("a");
    queue.saveNow();
    expect(calls.map((call) => call.changes)).toEqual(["a"]);

    queue.change("ab");
    queue.saveNow();
    expect(save).toHaveBeenCalledTimes(1);

    calls[0]?.answer({ revision: "r2", text: "a" });
    await settle();
    expect(calls.map((call) => call.changes)).toEqual(["a", "ab"]);
  });

  it("starts again from a file read anew only while nothing waits to save", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    const read: Start = { revision: "r9", text: "read" };

    queue.change("a");
    expect(queue.restart(read)).toBe(false);
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(queue.restart(read)).toBe(false);
    calls[0]?.answer({ revision: "r2", text: "a" });
    await settle();

    expect(queue.restart(read)).toBe(true);
    expect(queue.start).toBe(read);
    expect(queue.getState()).toMatchObject({ status: "saved", revision: "r9", waiting: false });
  });

  it("does nothing on saveNow() with nothing unsaved", () => {
    const { save } = fakeSave();
    const queue = new SaveQueue(loaded, save);

    queue.saveNow();
    expect(save).not.toHaveBeenCalled();
    expect(queue.getState().status).toBe("saved");
  });
});

describe("SaveQueue, after a failed save", () => {
  /** Fails the newest call and lets the queue handle it. */
  async function failLast(calls: ReturnType<typeof fakeSave>["calls"]) {
    calls.at(-1)?.fail();
    await settle();
  }

  it("tries again after 2s, 5s, 15s, then every 30s, and says when", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    await failLast(calls);

    for (const delay of [2_000, 5_000, 15_000, 30_000, 30_000]) {
      const tries = calls.length;
      expect(queue.getState().retryAt).toBe(Date.now() + delay);
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(calls).toHaveLength(tries);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(tries + 1);
      expect(calls.at(-1)?.changes).toBe("a");
      // While a try is on its way, none is timed.
      expect(queue.getState()).toMatchObject({ status: "not-saved", sending: true, retryAt: null });
      await failLast(calls);
    }
    expect(RETRY_AFTER_MS).toEqual([2_000, 5_000, 15_000, 30_000]);
  });

  it("starts the waits from 2s again once a save goes through", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    await failLast(calls);
    await vi.advanceTimersByTimeAsync(2_000);
    await failLast(calls);
    await vi.advanceTimersByTimeAsync(5_000);
    calls.at(-1)?.answer({ revision: "r2", text: "a" });
    await settle();
    expect(queue.getState()).toMatchObject({ status: "saved", retryAt: null, error: null });

    queue.change("ab");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    await failLast(calls);
    expect(queue.getState().retryAt).toBe(Date.now() + 2_000);
  });

  it("saveNow() tries at once instead of waiting, as the connection coming back does", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save);
    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    await failLast(calls);

    queue.saveNow();
    expect(calls).toHaveLength(2);
    expect(queue.getState().retryAt).toBeNull();
    calls[1]?.answer({ revision: "r2", text: "a" });
    await settle();
    // The timer it replaced doesn't fire later.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
  });

  it("doesn't time a try for a failure waiting won't fix: only a change or saveNow() sends", async () => {
    const { save, calls } = fakeSave();
    const queue = new SaveQueue(loaded, save, { retryWhen: () => "on-change" });
    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    await failLast(calls);

    expect(queue.getState()).toMatchObject({ status: "not-saved", retryAt: null });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(1);

    queue.change("ab");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls.at(-1)?.changes).toBe("ab");
  });

  it("takes the start a partial save reached, keeps the rest unsaved and times no try", async () => {
    const calls: { changes: string; start: Start }[] = [];
    const reached: Start = { revision: "r2", text: "part" };
    const save = vi.fn((changes: string, start: Start) => {
      calls.push({ changes, start });
      return calls.length === 1
        ? Promise.reject(new PartialSave(reached, "refused"))
        : Promise.resolve({ revision: "r3", text: changes });
    });
    const onError = vi.fn();
    const queue = new SaveQueue(loaded, save, { onError });
    queue.change("a");
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    await settle();

    expect(queue.start).toBe(reached);
    expect(queue.getState()).toMatchObject({
      status: "not-saved",
      revision: "r2",
      waiting: true,
      retryAt: null,
    });
    expect(onError).toHaveBeenCalledWith(expect.any(PartialSave));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(1);

    // Ctrl/⌘+S sends the rest again, from the start the partial save reached.
    queue.saveNow();
    await settle();
    expect(calls[1]).toEqual({ changes: "a", start: reached });
    expect(queue.getState()).toMatchObject({ status: "saved", revision: "r3", error: null });
  });
});

describe("SaveQueues", () => {
  it("tells its listeners when a queue opens, once per file", () => {
    const { save } = fakeSave();
    const queues = new SaveQueues<string, Start>();
    const opened = vi.fn();
    queues.subscribe(opened);
    const target = { nestId: "nest-1", id: "id-1", path: "notes.md" };

    queues.open(target, () => new SaveQueue(loaded, save));
    queues.open(target, () => new SaveQueue(loaded, save));
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("keys a file by its ID, else by its path", () => {
    const queues = new SaveQueues<string, Start>();
    const byId = queues.open(
      { nestId: "nest-1", id: "id-1", path: "notes.md" },
      () => new SaveQueue(loaded, vi.fn()),
    );
    const byPath = queues.open(
      { nestId: "nest-1", id: null, path: "notes.md" },
      () => new SaveQueue(loaded, vi.fn()),
    );

    expect(byPath).not.toBe(byId);
    expect(queues.get({ nestId: "nest-1", id: "id-1", path: "moved/notes.md" })).toBe(byId);
    expect(queues.get({ nestId: "nest-1", id: null, path: "notes.md" })).toBe(byPath);
    expect(queues.get({ nestId: "nest-1", id: null, path: "other.md" })).toBeNull();
  });

  it("keeps each Nest's files apart", () => {
    const queues = new SaveQueues<string, Start>();
    const create = () => new SaveQueue(loaded, vi.fn());
    const first = queues.open({ nestId: "nest-1", id: null, path: "notes/todo.md" }, create);
    const second = queues.open({ nestId: "nest-2", id: null, path: "notes/todo.md" }, create);
    const byId = queues.open({ nestId: "nest-1", id: "id-1", path: "a.md" }, create);

    expect(second).not.toBe(first);
    expect(queues.get({ nestId: "nest-2", id: "id-1", path: "a.md" })).toBeNull();
    expect(queues.get({ nestId: "nest-1", id: "id-1", path: "b.md" })).toBe(byId);
  });

  it("never gives a file without an ID the queue of a file whose ID is its path", () => {
    const queues = new SaveQueues<string, Start>();
    const byId = queues.open(
      { nestId: "nest-1", id: "notes.md", path: "a.md" },
      () => new SaveQueue(loaded, vi.fn()),
    );

    expect(queues.get({ nestId: "nest-1", id: null, path: "notes.md" })).toBeNull();
    expect(
      queues.open(
        { nestId: "nest-1", id: null, path: "notes.md" },
        () => new SaveQueue(loaded, vi.fn()),
      ),
    ).not.toBe(byId);
  });

  it("keeps saving after the view that made the changes is gone, and gives it back its queue", async () => {
    const { save, calls } = fakeSave();
    const queues = new SaveQueues<string, Start>();
    const target = { nestId: "nest-1", id: "id-1", path: "notes.md" };
    const create = vi.fn(() => new SaveQueue(loaded, save));
    const view = () => queues.open(target, create);

    const first = renderHook(view);
    first.result.current.change("a");
    first.unmount();

    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(calls.map((call) => call.changes)).toEqual(["a"]);

    const second = renderHook(view);
    expect(second.result.current.getState()).toMatchObject({
      status: "saving",
      revision: "r1",
      waiting: true,
    });
    calls[0]?.answer({ revision: "r2", text: "a" });
    await settle();
    expect(second.result.current.getState().revision).toBe("r2");
    expect(create).toHaveBeenCalledTimes(1);
  });
});
