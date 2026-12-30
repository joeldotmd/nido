import type { ChatTimeline } from "@nido/chats/client";
import { afterEach, expect, it } from "vitest";
import { forgetClosedTabChats, keepChat, keptChat, newestRows, resetKeptChats } from "./kept-chats";

const chat = (rows: number): ChatTimeline => ({
  items: Array.from({ length: rows }, (_, index) => ({
    kind: "message",
    id: `turn-${index}:0`,
    turnId: `turn-${index}`,
    at: "2026-01-01T00:00:00.000Z",
    text: `Message ${index}`,
  })) as unknown as ChatTimeline["items"],
  turns: [],
  requests: [],
  head: null,
  hasMore: false,
  seq: 0,
  start: "00000000-0000-4000-8000-000000000001",
  stale: false,
});

afterEach(resetKeptChats);

it("keeps a chat until its tab closes", () => {
  const left = { timeline: chat(1), atEnd: true };
  keepChat("nest-a", "chat-1", { id: "tab-1" }, left);
  keepChat("nest-b", "chat-1", { id: "tab-3" }, left);
  forgetClosedTabChats("nest-a", new Set(["tab-1", "tab-2"]));
  expect(keptChat("nest-a", "chat-1")).toMatchObject(left);
  forgetClosedTabChats("nest-a", new Set(["tab-2"]));
  expect(keptChat("nest-a", "chat-1")).toBeNull();
  // The other Nest's tabs aren't in the list.
  expect(keptChat("nest-b", "chat-1")).toMatchObject(left);
});

it("keeps only the last five chats you left", () => {
  const tab = { id: "tab-1" };
  for (const id of ["1", "2", "3", "4", "5", "1", "6"]) {
    keepChat("nest", id, tab, { timeline: chat(1), atEnd: true });
  }
  const kept = ["1", "2", "3", "4", "5", "6"].filter((id) => keptChat("nest", id));
  expect(kept).toEqual(["1", "3", "4", "5", "6"]);
});

it("keeps the newest 50 rows and marks older rows as available", () => {
  const long = newestRows(chat(120));
  expect(long.items).toHaveLength(50);
  expect(long.items[0]?.id).toBe("turn-70:0");
  expect(long.hasMore).toBe(true);
  const short = chat(3);
  expect(newestRows(short)).toBe(short);
});
