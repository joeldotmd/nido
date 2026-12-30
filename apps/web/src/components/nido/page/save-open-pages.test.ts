import { afterEach, describe, expect, it, vi } from "vitest";
import { SaveQueue } from "../save-queue";
import { saveOpenPages } from "./save-open-pages";

type Queue = SaveQueue<string, { revision: string }>;
const open = vi.hoisted(() => ({ queues: [] as unknown[] }));
vi.mock("./use-page-saving", () => ({ pageSaveQueues: { all: () => open.queues } }));

/** Call `answer` to complete the save or `refuse` to make it fail. */
function openPage() {
  let answer = () => {};
  let refuse = () => {};
  const save = vi.fn(
    () =>
      new Promise<{ revision: string }>((resolve, reject) => {
        answer = () => resolve({ revision: "2" });
        refuse = () => reject(new Error("Not saved"));
      }),
  );
  const queue: Queue = new SaveQueue({ revision: "1" }, save);
  open.queues.push(queue);
  return { queue, save, answer: () => answer(), refuse: () => refuse() };
}

/** Give the save queue one turn to process the result before checking the promise. */
async function settled(promise: Promise<unknown>) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  return Promise.race([promise.then(() => true), Promise.resolve(false)]);
}

afterEach(() => {
  open.queues = [];
  vi.useRealTimers();
});

describe("saveOpenPages", () => {
  it("returns false without saving when every page is up to date", async () => {
    const page = openPage();
    expect(await saveOpenPages()).toBe(false);
    expect(page.save).not.toHaveBeenCalled();
  });

  it("starts saving immediately and waits for the response", async () => {
    const page = openPage();
    page.queue.change("typed");
    const saving = saveOpenPages();
    expect(page.save).toHaveBeenCalledTimes(1);
    expect(await settled(saving)).toBe(false);
    page.answer();
    expect(await saving).toBe(true);
  });

  it("returns true even if the save fails", async () => {
    const page = openPage();
    page.queue.change("typed");
    const saving = saveOpenPages();
    page.refuse();
    expect(await saving).toBe(true);
    page.queue.discard();
  });

  it("stops waiting after the first save even if typing continues", async () => {
    const page = openPage();
    page.queue.change("typed");
    const saving = saveOpenPages();
    page.queue.change("typed more");
    page.answer();
    expect(await saving).toBe(true);
    page.queue.discard();
  });

  it("stops waiting after 5s if the save hasn’t finished", async () => {
    vi.useFakeTimers();
    openPage().queue.change("typed");
    const saving = saveOpenPages();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await saving).toBe(true);
  });
});
