import type { ChatsHost } from "@nido/chats/client";
import { useChatStream } from "@nido/chats/screens";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import chatsAnswers from "@/demo/chats-answers.json";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
