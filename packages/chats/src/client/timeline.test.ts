import { describe, expect, test } from "bun:test";
import type { ChatsEvent, TimelineItem, TimelineWindow } from "../contract";
import { followChat, loadChat } from "./chat-stream";
import type { ChatsHost } from "./host";
import { applyChatsEvent, chatsEventsQuery, timelineFromWindow } from "./timeline";

const thread = "CONV-000000000000000000000001";
const turnId = "00000000-0000-7000-8000-000000000001";
const message: TimelineItem = {
  id: `${turnId}:0`,
  turnId,
  kind: "message",
  text: "Say pong, please",
  sentAt: "2026-01-01T09:00:02.000Z",
};
const reply: TimelineItem = { id: `${turnId}:1`, turnId, kind: "reply-text", text: "" };
const window: TimelineWindow = {
  items: [message],
  turns: [],
  requests: [],
  hasMore: false,
  seq: 2,
};

const play = (events: ChatsEvent[]) =>
  events.reduce(applyChatsEvent, timelineFromWindow(window, null));

describe("a chat's timeline", () => {
  test("reads the window oldest first", () => {
    const newestFirst = { ...window, items: [reply, message] };
    expect(timelineFromWindow(newestFirst).items).toEqual([message, reply]);
  });

  test("adds items and their text in the order the stream sends them", () => {
    const timeline = play([
      { thread, seq: 3, type: "item", item: reply },
      { thread, seq: 4, type: "text", itemId: reply.id, append: "po" },
      { thread, seq: 5, type: "text", itemId: reply.id, append: "ng" },
    ]);
    expect(timeline.items).toEqual([message, { ...reply, text: "pong" }]);
    expect(timeline.seq).toBe(5);
  });

  test("replaces an item sent again in its place", () => {
    const timeline = play([
      { thread, seq: 3, type: "item", item: reply },
      { thread, seq: 4, type: "item", item: { ...message, text: "Say ping" } },
    ]);
    expect(timeline.items.map(({ id }) => id)).toEqual([message.id, reply.id]);
    expect(timeline.items[0]).toMatchObject({ text: "Say ping" });
  });

  test("never adds an event it already holds twice", () => {
    const text: ChatsEvent = { thread, seq: 4, type: "text", itemId: reply.id, append: "po" };
    const timeline = play([{ thread, seq: 3, type: "item", item: reply }, text, text]);
    expect(timeline.items[1]).toMatchObject({ text: "po" });
    // Events from before the window was loaded are already in it.
    expect(play([{ thread, seq: 2, type: "item", item: reply }]).items).toEqual([message]);
  });

  test("leaves another chat's events out", () => {
    const head = { ...headOf(thread), id: "CONV-000000000000000000000002" };
    const timeline = [{ thread, seq: 3, type: "item", item: reply } satisfies ChatsEvent].reduce(
      applyChatsEvent,
      timelineFromWindow(window, head),
    );
    expect(timeline.items).toEqual([message]);
  });

  test("keeps requests until they close, and the chat's head", () => {
    const request = {
      id: "request-1",
      turnId,
      kind: "permission" as const,
      title: "Edit login.ts",
      text: null,
      openedAt: "2026-01-01T09:00:03.000Z",
    };
    const asked = play([
      { thread, seq: 3, type: "request", request },
      { thread, seq: 4, type: "thread", head: headOf(thread) },
    ]);
    expect(asked.requests).toEqual([request]);
    expect(asked.head?.title).toBe("Say pong, please");
    const closed = applyChatsEvent(asked, {
      thread,
      seq: 5,
      type: "request-closed",
      requestId: request.id,
      answer: "allow-once",
    });
    expect(closed.requests).toEqual([]);
  });

  test("asks for the window again when the server has lost the events after it", () => {
    expect(play([{ thread, seq: 3, type: "resync" }]).stale).toBe(true);
  });

  test("marks the timeline stale even when a resync has a lower event number", () => {
    const held = { ...play([]), seq: 12 };
    expect(applyChatsEvent(held, { thread, seq: 1, type: "resync" }).stale).toBe(true);
  });
});

test("the stream continues each chat after its last number", () => {
  const seen = new Map([
    [thread, 12],
    ["CONV-000000000000000000000002", 0],
  ]);
  expect(chatsEventsQuery(seen)).toBe(
    `threads=${thread},CONV-000000000000000000000002&after=${thread}:12,CONV-000000000000000000000002:0`,
  );
});

describe("following a chat", () => {
  /** A host whose stream records each path it opened, and sends what `send` is given. */
  function fakeHost() {
    const opened: string[] = [];
    let send: (data: string) => void = () => {};
    let path: () => string = () => "";
    const host: ChatsHost = {
      get: async (asked, guard) => {
        const answer = asked.endsWith("/timeline") ? window : { thread: headOf(thread) };
        if (!guard(answer)) throw new Error(`Unexpected answer for ${asked}`);
        return answer;
      },
      post: () => Promise.reject(new Error("Not used here")),
      postBytes: () => Promise.reject(new Error("Not used here")),
      follow(at, events) {
        path = at;
        opened.push(at());
        send = (data) => events.chats?.(data);
        return { close() {} };
      },
    };
    // The host opening the stream again, as after the browser gave up on it.
    const reopen = () => opened.push(path());
    return { host, opened, send: (data: string) => send(data), reopen };
  }

  test("loads the chat's head and window", async () => {
    const timeline = await loadChat(fakeHost().host, thread, new AbortController().signal);
    expect(timeline.head?.id).toBe(thread);
    expect(timeline.items).toEqual([message]);
    expect(timeline.seq).toBe(2);
  });

  test("opens again after the last number it has", () => {
    const { host, opened, send, reopen } = fakeHost();
    let timeline = timelineFromWindow(window);
    followChat(
      host,
      thread,
      () => timeline.seq,
      (event) => {
        timeline = applyChatsEvent(timeline, event);
      },
    );
    send(JSON.stringify({ thread, seq: 3, type: "item", item: reply }));
    send("not an event");
    send(JSON.stringify({ thread, seq: 4, type: "nothing" }));
    reopen();
    expect(opened).toEqual([
      `/chats/events?threads=${thread}&after=${thread}:2`,
      `/chats/events?threads=${thread}&after=${thread}:3`,
    ]);
    expect(timeline.items).toEqual([message, reply]);
  });
});

function headOf(id: string) {
  return {
    id,
    title: "Say pong, please",
    folder: "~/projects/software-project",
    createdAt: "2026-01-01T09:00:01.000Z",
    lastActivityAt: "2026-01-01T09:00:02.000Z",
    archived: false,
    state: "running" as const,
    next: { agent: "fake", model: null, effort: null, mode: null },
    agents: ["fake"],
    riskyModesAllowed: false,
    branch: null,
    turns: 1,
  };
}
