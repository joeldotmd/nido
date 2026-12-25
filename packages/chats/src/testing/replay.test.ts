import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { ChatsEvent } from "../contract";
import { replayEvents, replayTimes } from "./replay";

// The replay on fake time. The demo's recorded streams are replayed in full in
// `apps/web/src/demo/demo-handlers.test.ts`; these cover the timing rules.

const thread = "CONV-000000000000000000000001";
const turnId = "00000000-0000-7000-8000-000000000001";
const thinking = `${turnId}:thinking-1`;
const reply = `${turnId}:1`;

/** A message sent at 9:00:02, a thought from 9:00:05 to 9:00:06, then a reply with no times. */
const events: ChatsEvent[] = [
  {
    thread,
    seq: 1,
    type: "item",
    item: {
      id: `${turnId}:0`,
      turnId,
      kind: "message",
      text: "Hi",
      sentAt: "2026-01-01T09:00:02.000Z",
    },
  },
  {
    thread,
    seq: 2,
    type: "item",
    item: {
      id: thinking,
      turnId,
      kind: "thinking",
      text: "",
      startedAt: "2026-01-01T09:00:05.000Z",
      endedAt: null,
    },
  },
  { thread, seq: 3, type: "text", itemId: thinking, append: "One word." },
  { thread, seq: 4, type: "text", itemId: thinking, append: " Back." },
  {
    thread,
    seq: 5,
    type: "item",
    item: {
      id: thinking,
      turnId,
      kind: "thinking",
      text: "One word. Back.",
      startedAt: "2026-01-01T09:00:05.000Z",
      endedAt: "2026-01-01T09:00:06.000Z",
    },
  },
  { thread, seq: 6, type: "item", item: { id: reply, turnId, kind: "reply-text", text: "" } },
  { thread, seq: 7, type: "text", itemId: reply, append: "po" },
  { thread, seq: 8, type: "text", itemId: reply, append: "ng" },
];

let played: ChatsEvent[];
const play = (event: ChatsEvent) => played.push(event);

beforeEach(() => {
  jest.useFakeTimers();
  played = [];
});

afterEach(() => {
  jest.useRealTimers();
});

test("each event plays at its latest time, and those with none play evenly between", () => {
  expect(replayTimes(events)).toEqual([0, 3000, 3333, 3667, 4000, 4100, 4200, 4300]);
});

test("an event never plays before the one ahead of it", () => {
  // A message sent before the thought started, but streamed after it.
  expect(replayTimes(events.slice(0, 2).reverse())).toEqual([0, 0]);
});

test("the replay gives the same events in the same order, each at its time", () => {
  replayEvents(events, play);
  jest.advanceTimersByTime(0);
  expect(played).toEqual(events.slice(0, 1));

  jest.advanceTimersByTime(2999);
  expect(played).toHaveLength(1);
  jest.advanceTimersByTime(1);
  expect(played).toEqual(events.slice(0, 2));

  jest.advanceTimersByTime(4300 - 3000);
  expect(played).toEqual(events);
  expect(jest.getTimerCount()).toBe(0);
});

test("the replay starts after the number it is given, at once", () => {
  replayEvents(events, play, { after: 5 });
  jest.advanceTimersByTime(0);
  expect(played).toEqual(events.slice(5, 6));

  jest.advanceTimersByTime(200);
  expect(played).toEqual(events.slice(5));
});

test("a stopped replay plays nothing more", () => {
  const stop = replayEvents(events, play);
  jest.advanceTimersByTime(0);
  jest.advanceTimersByTime(3000);
  stop();
  jest.advanceTimersByTime(10_000);
  expect(played).toEqual(events.slice(0, 2));
  expect(jest.getTimerCount()).toBe(0);
});

test("a replay after the last event plays nothing", () => {
  replayEvents(events, play, { after: 8 });
  jest.advanceTimersByTime(10_000);
  expect(played).toEqual([]);
});
