import { describe, expect, test } from "bun:test";
import type { ChatsEvent, TimelineItem, TimelineWindow, TurnRecord } from "../contract";
import { followChat, loadChat, loadOlderWindow } from "./chat-stream";
import type { ChatsHost } from "./host";
import {
  applyChatsEvent,
  chatsEventsQuery,
  fromRow,
  oldestRowId,
  replyTexts,
  timelineFromWindow,
  withOlderItems,
} from "./timeline";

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
const start = "00000000-0000-4000-8000-000000000001";
const window: TimelineWindow = {
  items: [message],
  turns: [],
  requests: [],
  hasMore: false,
  seq: 2,
  start,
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
  expect(chatsEventsQuery(new Map([[thread, 12]]), start)).toBe(
    `threads=${thread}&after=${thread}:12&start=${start}`,
  );
});

test("joins each reply's text in order and skips messages and empty text", () => {
  const retry = "00000000-0000-7000-8000-000000000002";
  const text = (id: string, turn: string, words: string): TimelineItem => ({
    id: `${turn}:${id}`,
    turnId: turn,
    kind: "reply-text",
    text: words,
  });
  const texts = replyTexts([
    message,
    text("1", turnId, "First"),
    text("2", turnId, ""),
    text("3", turnId, "Second"),
    text("0", retry, "Again"),
  ]);
  expect([...texts]).toEqual([
    [turnId, "First\n\nSecond"],
    [retry, "Again"],
  ]);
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
      patch: () => Promise.reject(new Error("Not used here")),
      delete: () => Promise.reject(new Error("Not used here")),
      fileUrl: (path) => path,
      pdfPicture: async () => null,
      openFile: () => {},
      itemAddress: () => "",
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
      () => timeline,
      (event) => {
        timeline = applyChatsEvent(timeline, event);
      },
    );
    send(JSON.stringify({ thread, seq: 3, type: "item", item: reply }));
    send("not an event");
    send(JSON.stringify({ thread, seq: 4, type: "nothing" }));
    reopen();
    expect(opened).toEqual([
      `/chats/events?threads=${thread}&after=${thread}:2&start=${start}`,
      `/chats/events?threads=${thread}&after=${thread}:3&start=${start}`,
    ]);
    expect(timeline.items).toEqual([message, reply]);
  });
});

function headOf(id: string) {
  return {
    id,
    title: "Say pong, please",
    folder: "~/projects/software-project",
    path: null,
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

describe("older items", () => {
  const row = (place: number): TimelineItem => ({
    id: `${turnId}:${place}`,
    turnId,
    kind: "event",
    text: `Row ${place}`,
  });
  const list: TimelineItem = { id: `${turnId}:3`, turnId, kind: "plan", entries: [] };
  const rows = Array.from({ length: 12 }, (_, place) => (place === 3 ? list : row(place)));

  /** Answers windows of `rows` as the route does, the to-do list of a cut reply included. */
  const hostOf = (asked: string[]): ChatsHost => ({
    get: async (path, guard) => {
      asked.push(path);
      const { searchParams } = new URL(path, "http://localhost");
      const before = searchParams.get("before");
      const newestFirst = rows.toReversed();
      const start = before === null ? 0 : newestFirst.findIndex(({ id }) => id === before) + 1;
      const items = newestFirst.slice(start, start + Number(searchParams.get("limit") ?? 4));
      const older = newestFirst.slice(start + items.length);
      const answer: unknown = path.includes("/timeline")
        ? {
            ...window,
            items: older.includes(list) ? [...items, list] : items,
            hasMore: older.length > 0,
          }
        : { thread: headOf(thread) };
      if (!guard(answer)) throw new Error(`Not the answer expected at ${path}.`);
      return answer;
    },
    post: () => Promise.reject(new Error("Nothing to post.")),
    postBytes: () => Promise.reject(new Error("Nothing to post.")),
    patch: () => Promise.reject(new Error("Nothing to post.")),
    delete: () => Promise.reject(new Error("Nothing to delete.")),
    follow: () => ({ close() {} }),
    fileUrl: (path) => path,
    pdfPicture: async () => null,
    openFile: () => {},
    itemAddress: () => "",
  });
  const { signal } = new AbortController();

  test("page to the first item, in order and without repeats", async () => {
    const host = hostOf([]);
    let timeline = await loadChat(host, thread, signal);
    expect(oldestRowId(timeline)).toBe(row(8).id);
    for (let pages = 0; timeline.hasMore && pages < 5; pages++) {
      const before = oldestRowId(timeline);
      if (before === null) throw new Error("No oldest row.");
      timeline = withOlderItems(timeline, await loadOlderWindow(host, thread, before, signal));
    }
    expect(timeline.items).toEqual(rows);
    expect(timeline.hasMore).toBe(false);
  });

  test("keep what a reply streamed while they loaded", async () => {
    const host = hostOf([]);
    const before = await loadChat(host, thread, signal);
    const older = await loadOlderWindow(host, thread, row(8).id, signal);
    const streaming = { ...reply, id: `${turnId}:12` };
    const streamed = [
      { thread, seq: 3, type: "item", item: streaming } satisfies ChatsEvent,
      { thread, seq: 4, type: "text", itemId: streaming.id, append: "pong" } satisfies ChatsEvent,
    ].reduce(applyChatsEvent, before);
    const timeline = withOlderItems(streamed, older);
    expect(timeline.items.at(-1)).toEqual({ ...streaming, text: "pong" });
    expect(timeline.seq).toBe(4);
  });

  test("load again back to a row the chat held", async () => {
    const asked: string[] = [];
    const timeline = await loadChat(hostOf(asked), thread, signal, row(1).id);
    // The last request also fetched row 0. It must still be available to load later.
    expect(timeline.items).toEqual(rows.slice(1));
    expect(timeline.hasMore).toBe(true);
    expect(asked.at(-1)).toContain("limit=200");
  });

  test("load back into a reply with its to-do list first, then the rest in order", async () => {
    const host = hostOf([]);
    const timeline = await loadChat(host, thread, signal, row(5).id);
    expect(timeline.items).toEqual([list, ...rows.slice(5)]);
    const older = await loadOlderWindow(host, thread, row(5).id, signal, 200);
    expect(withOlderItems(timeline, older).items).toEqual(rows);
  });

  test("leave out the turns above the row they load back to", () => {
    const [first, second] = ["A", "B"].map((id) => ({ id }) as TurnRecord);
    const items = [
      { ...row(0), turnId: "A" },
      { ...row(1), turnId: "B" },
    ];
    const timeline = { ...timelineFromWindow(window), items, turns: [first!, second!] };
    expect(fromRow(timeline, row(1).id).turns).toEqual([second!]);
    expect(fromRow(timeline, row(0).id)).toBe(timeline);
    expect(fromRow(timeline, "unknown")).toBe(timeline);
  });
});
