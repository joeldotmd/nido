import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { toast } from "@nido/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAVE_AFTER_PAUSE_MS, SaveQueue, SaveQueues } from "../save-queue";
import { PageSaveError, type PageStart } from "./page-save";
import {
  leavingPage,
  pageSaveNames,
  retryingHeld,
  saveNowWithHeld,
  savingAnyway,
  watchPageSaves,
} from "./page-save-alerts";
import { retryWhen } from "./save-sentences";

/** A queue whose saves the test answers, opened in `queues` for one Page. */
function openPage(queues: SaveQueues<ProseMirrorNode, PageStart>, name = "Trip plan") {
  const calls: { resolve(): void; reject(error: unknown): void; leaving: boolean }[] = [];
  const queue = queues.open({ nestId: "n", id: name, path: `${name}.md` }, () => {
    return new SaveQueue<ProseMirrorNode, PageStart>(
      // Only the revision is read.
      fromRevision("r1"),
      () =>
        new Promise((resolve, reject) => {
          calls.push({
            resolve: () => resolve(fromRevision(`r${calls.length + 1}`)),
            reject,
            // Whether the save went while the page was being left, as a request with keepalive.
            leaving: leavingPage(),
          });
        }),
      { retryWhen },
    );
  });
  pageSaveNames.set(queue, name);
  return { queue, calls };
}

/** A start holding only a revision, all a queue reads of it. */
function fromRevision(revision: string): PageStart {
  const value: unknown = { revision };
  if (!isStart(value)) throw new Error("not a start");
  return value;
}
const isStart = (value: unknown): value is PageStart =>
  typeof value === "object" && value !== null && "revision" in value;

/** The editor's document, as far as the queue cares: anything it can hand back. */
function anyDoc(): ProseMirrorNode {
  const value: unknown = {};
  if (!isDoc(value)) throw new Error("not a doc");
  return value;
}
const isDoc = (value: unknown): value is ProseMirrorNode => typeof value === "object";

const settle = () => vi.advanceTimersByTimeAsync(0);

let stop: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(toast, "add").mockImplementation(() => "");
  vi.spyOn(toast, "update").mockImplementation(() => {});
  vi.spyOn(toast, "close").mockImplementation(() => {});
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The last line the toast was given, by add or update. */
function lastLine(): unknown {
  const adds = vi.mocked(toast.add).mock.calls.map(([options]) => options.description);
  const updates = vi
    .mocked(toast.update)
    .mock.calls.map(([, options]) =>
      typeof options === "function" ? undefined : options.description,
    );
  return [...adds, ...updates].at(-1);
}

async function failOnce(queues: SaveQueues<ProseMirrorNode, PageStart>, error: unknown) {
  const page = openPage(queues);
  page.queue.change(anyDoc());
  vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
  page.calls.at(-1)?.reject(error);
  await settle();
  return page;
}

describe("watchPageSaves", () => {
  it("shows the failed save with a live countdown, then 'Trying again…', and closes once it saves", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    const page = await failOnce(queues, new Error("offline"));

    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "“Trip plan” couldn’t be saved",
        description: "Trying again in 2 seconds.",
        type: "error",
        timeout: 0,
      }),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(lastLine()).toBe("Trying again in 1 second.");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(lastLine()).toBe("Trying again…");

    page.calls.at(-1)?.resolve();
    await settle();
    expect(toast.close).toHaveBeenCalledOnce();
  });

  it("gives the permission reason with no countdown, and still tries again on the timer", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    const page = await failOnce(queues, new PageSaveError({ status: "not-permitted" }));
    expect(lastLine()).toBe("The server isn't allowed to change this file.");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(page.calls).toHaveLength(2);
    expect(lastLine()).toBe("The server isn't allowed to change this file.");
  });

  it("offers 'Save anyway' for a read-only file, which saves at once and holds for the Page", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    const page = await failOnce(queues, new PageSaveError({ status: "read-only" }));
    const options = vi.mocked(toast.add).mock.calls.at(-1)?.[0];
    expect(options?.description).toBe("This file is read-only.");
    expect(options?.actionProps?.children).toBe("Save anyway");
    // Not tried again on a timer.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.calls).toHaveLength(1);

    const onClick = options?.actionProps?.onClick;
    if (onClick) Reflect.apply(onClick, undefined, []);
    expect(savingAnyway.has(page.queue)).toBe(true);
    expect(page.calls).toHaveLength(2);
  });

  it("shows no toast for a Page whose file is gone, keeps its text unsaved and doesn't try again", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    const page = await failOnce(queues, new PageSaveError({ status: "not-found" }));
    expect(toast.add).not.toHaveBeenCalled();
    expect(page.queue.unsaved).not.toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event("online"));
    expect(page.calls).toHaveLength(1);
    // Once a restore wrote it, nothing is left to send.
    expect(page.queue.discard()).toBe(true);
    expect(page.queue.unsaved).toBeNull();
    expect(page.queue.getState()).toMatchObject({ status: "saved", waiting: false, error: null });
  });

  it("keeps a closed toast closed while the same failure repeats", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    const page = await failOnce(queues, new Error("offline"));
    vi.mocked(toast.add).mock.calls.at(-1)?.[0].onClose?.();
    vi.mocked(toast.add).mockClear();
    vi.mocked(toast.update).mockClear();

    await vi.advanceTimersByTimeAsync(2_000);
    page.calls.at(-1)?.reject(new Error("offline"));
    await settle();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(toast.add).not.toHaveBeenCalled();
    expect(toast.update).not.toHaveBeenCalled();
  });

  it("tries at once when the connection comes back, and saves at once when the page is hidden", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    const page = await failOnce(queues, new Error("offline"));
    window.dispatchEvent(new Event("online"));
    expect(page.calls).toHaveLength(2);
    page.calls.at(-1)?.resolve();
    await settle();

    page.queue.change(anyDoc());
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(page.calls).toHaveLength(3);
  });

  it("marks the page as being left while it's hidden or unloading, so its saves outlive it", () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    expect(leavingPage()).toBe(false);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(leavingPage()).toBe(true);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(leavingPage()).toBe(false);
    window.dispatchEvent(new Event("pagehide"));
    expect(leavingPage()).toBe(true);
    // Back from the browser's cache: the page shows again.
    window.dispatchEvent(new Event("pageshow"));
    expect(leavingPage()).toBe(false);
  });

  it("sends the save made as the site is left with keepalive, and not later ones once the leave is cancelled", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    const page = openPage(queues);
    page.queue.change(anyDoc());
    // "Leave site?" shows, and is cancelled: no pagehide or visibilitychange follows.
    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(page.calls.map((call) => call.leaving)).toEqual([true]);
    expect(leavingPage()).toBe(false);
    page.calls.at(-1)?.resolve();
    await settle();
    page.queue.change(anyDoc());
    vi.advanceTimersByTime(SAVE_AFTER_PAUSE_MS);
    expect(page.calls.map((call) => call.leaving)).toEqual([true, false]);
  });

  it("asks before the site is left while something is unsaved, and not otherwise", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    stop = watchPageSaves(queues);
    const page = openPage(queues);
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    page.queue.change(anyDoc());
    expect(leave()).toBe(true);
    page.calls.at(-1)?.resolve();
    await settle();
    expect(leave()).toBe(false);
  });
});

describe("saveNowWithHeld", () => {
  it("asks the next save to try refused blocks only when something waits to save", async () => {
    const queues = new SaveQueues<ProseMirrorNode, PageStart>();
    const { queue, calls } = openPage(queues);
    // Nothing waits: nothing is sent, and no later save is asked to try refused blocks.
    saveNowWithHeld(queue);
    expect(calls).toHaveLength(0);
    expect(retryingHeld.has(queue)).toBe(false);
    // With a change waiting, it saves at once, refused blocks included.
    queue.change(anyDoc());
    saveNowWithHeld(queue);
    expect(calls).toHaveLength(1);
    expect(retryingHeld.has(queue)).toBe(true);
    calls[0]?.resolve();
    await settle();
  });
});
