import type { ChatsHost } from "@nido/chats/client";
import { useChatStream } from "@nido/chats/screens";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import chatsAnswers from "@/demo/chats-answers.json";

afterEach(cleanup);

it("recovers skipped messages when the old stream sends a late event", async () => {
  const { created, timeline } = chatsAnswers.chats["CONV-000000000000000000000001"];
  const { thread } = created;
  const loads: ((window: unknown) => void)[] = [];
  const streams: { path: string; send(event: object): void }[] = [];
  const unused = () => Promise.reject(new Error("Not used"));
  const host: ChatsHost = {
    async get(path, guard) {
      const answer = path.includes("/timeline")
        ? await new Promise((resolve) => loads.push(resolve))
        : { thread };
      if (guard(answer)) return answer;
      throw new Error(`Unexpected answer for ${path}`);
    },
    post: unused,
    patch: unused,
    postBytes: unused,
    delete: unused,
    follow(path, listeners) {
      const send = (event: object) =>
        listeners.chats?.(JSON.stringify({ thread: thread.id, ...event }));
      streams.push({ path: path(), send });
      return { close() {} };
    },
  };
  const { result } = renderHook(() => useChatStream(host, thread.id));
  await waitFor(() => expect(loads).toHaveLength(1));
  await act(async () => loads[0]?.({ ...timeline, seq: 10 }));
  expect(streams).toHaveLength(1);
  expect(streams[0]?.path).toContain(":10");

  const message = (seq: number, id: string) => ({
    seq,
    type: "item",
    item: { ...timeline.items.find(({ kind }) => kind === "message"), id },
  });
  // The server can no longer replay events from 10.
  act(() => streams[0]?.send({ seq: 20, type: "resync" }));
  await waitFor(() => expect(loads).toHaveLength(2));
  await act(async () => {
    streams[0]?.send(message(21, "missed"));
    loads[1]?.({ ...timeline, seq: 20 });
    // Let the reload finish before the old stream closes.
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    streams[0]?.send(message(22, "early"));
  });

  expect(streams).toHaveLength(2);
  expect(streams[1]?.path).toContain(":20");
  await act(async () => {
    streams[1]?.send(message(21, "missed"));
    streams[1]?.send(message(22, "early"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  const ids = result.current.timeline?.items.map(({ id }) => id);
  expect(ids?.slice(-2)).toEqual(["missed", "early"]);
});
