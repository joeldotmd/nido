import type { ChatsHost } from "@nido/chats/client";
import { useChatStream } from "@nido/chats/screens";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import chatsAnswers from "@/demo/chats-answers.json";
import { keepPlace } from "./use-older-messages";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A scroller at the window's top whose children are as high as their `data-height`. */
function showRows(heights: Record<string, number>) {
  const scroller = document.createElement("div");
  let scrollTop = 0;
  Object.defineProperty(scroller, "scrollTop", {
    get: () => scrollTop,
    set: (top: number) => (scrollTop = top),
  });
  const heightOf = (row: Element) => Number(row.getAttribute("data-height"));
  Object.defineProperty(scroller, "scrollHeight", {
    get: () => [...scroller.children].reduce((sum, row) => sum + heightOf(row), 0),
  });
  const rowOf = (id: string, height: number) => {
    const row = document.createElement("p");
    row.dataset.rowId = id;
    row.dataset.height = String(height);
    row.getBoundingClientRect = () => {
      const rows = [...scroller.children];
      const above = rows.slice(0, rows.indexOf(row)).reduce((sum, each) => sum + heightOf(each), 0);
      return new DOMRect(0, above - scrollTop, 100, height);
    };
    return row;
  };
  scroller.append(...Object.entries(heights).map(([id, height]) => rowOf(id, height)));
  document.body.append(scroller);
  return { scroller, rowOf };
}

it("keeps the row at the top in place while rows come in above and a reply grows below", () => {
  const { scroller, rowOf } = showRows({ a: 100, b: 100, c: 400 });
  scroller.scrollTop = 120;
  keepPlace(scroller, () => {
    scroller.prepend(rowOf("older", 250));
    scroller.lastElementChild?.setAttribute("data-height", "900");
  });
  expect(scroller.scrollTop).toBe(370);
});

it("keeps the distance from the end when the row at the top is gone", () => {
  const { scroller, rowOf } = showRows({ a: 100, b: 100, c: 400 });
  scroller.scrollTop = 20;
  keepPlace(scroller, () => scroller.firstElementChild?.replaceWith(rowOf("fold", 300)));
  expect(scroller.scrollTop).toBe(220);
});

it("keeps the reader's place when a load fails and when it's tried again", async () => {
  const { created, timeline } = chatsAnswers.chats["CONV-000000000000000000000001"];
  const { thread } = created;
  const [newest, ...rest] = timeline.items;
  const answers: unknown[] = [new Error("Offline"), { ...timeline, items: rest, hasMore: false }];
  const host: ChatsHost = {
    async get(path, guard) {
      const answer = path.includes("before=")
        ? answers.shift()
        : path.endsWith("/timeline")
          ? { ...timeline, items: [newest], hasMore: true }
          : { thread };
      if (guard(answer)) return answer;
      throw answer;
    },
    post: () => Promise.reject(new Error("Not used")),
    patch: () => Promise.reject(new Error("Not used")),
    postBytes: () => Promise.reject(new Error("Not used")),
    delete: () => Promise.reject(new Error("Not used")),
    follow: () => ({ close() {} }),
  };
  const drawOlder = vi.fn((draw: () => void) => draw());
  const { result } = renderHook(() => useChatStream(host, thread.id, { drawOlder }));
  await waitFor(() => expect(result.current.timeline?.hasMore).toBe(true));

  let more: boolean | undefined;
  await act(async () => void (more = await result.current.loadOlder()));
  expect(more).toBe(false);
  expect(result.current.older.error).toEqual(new Error("Offline"));
  // The first draw shows the placeholders. The second replaces them with a shorter error row.
  expect(drawOlder).toHaveBeenCalledTimes(2);

  await act(async () => void (await result.current.loadOlder()));
  expect(result.current.older.error).toBeNull();
  expect(result.current.timeline?.items).toHaveLength(timeline.items.length);
  // Retrying brings back the placeholders before the older messages replace them.
  expect(drawOlder).toHaveBeenCalledTimes(4);
});

it("keeps the whole reply when an event arrives as the chat loads again", async () => {
  const { created, timeline } = chatsAnswers.chats["CONV-000000000000000000000001"];
  const { thread } = created;
  const again = Promise.withResolvers<unknown>();
  const windows = [{ ...timeline, items: [], seq: 1 }, again.promise];
  const streams: { path: string; closed: boolean; emit: (event: object) => void }[] = [];
  const host: ChatsHost = {
    async get(path, guard) {
      const answer = path.endsWith("/timeline") ? await windows.shift() : { thread };
      if (guard(answer)) return answer;
      throw new Error("Not used");
    },
    post: () => Promise.reject(new Error("Not used")),
    patch: () => Promise.reject(new Error("Not used")),
    postBytes: () => Promise.reject(new Error("Not used")),
    delete: () => Promise.reject(new Error("Not used")),
    follow: (path, { chats }) => {
      const stream = {
        path: path(),
        closed: false,
        emit: (event: object) => {
          if (!stream.closed) chats?.(JSON.stringify({ thread: thread.id, ...event }));
        },
      };
      streams.push(stream);
      return { close: () => void (stream.closed = true) };
    },
  };
  renderHook(() => useChatStream(host, thread.id));
  await waitFor(() => expect(streams).toHaveLength(1));
  act(() => streams[0]!.emit({ seq: 5, type: "resync" }));

  // The new window ends before the running reply. Its last event arrives on the old stream
  // before React opens the new one.
  again.resolve({ ...timeline, seq: 5 });
  for (let tick = 0; tick < 50; tick++) {
    streams[0]!.emit({ seq: 9, type: "thread", head: thread });
    await Promise.resolve();
  }
  await waitFor(() => expect(streams).toHaveLength(2));
  expect(streams[1]!.path).toContain(`after=${thread.id}:5`);
});
