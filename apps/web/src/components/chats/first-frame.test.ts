import type { ChatTimeline } from "@nido/chats/client";
import { expect, it } from "vitest";
import { turnsThatFill } from "./first-frame";

/** Each turn has a message, a step, and a reply of `length` characters. */
const chat = (turns: number, length: number) =>
  ({
    items: Array.from({ length: turns }, (_, turn) => [
      { kind: "message", id: `turn-${turn}:0`, turnId: `turn-${turn}`, text: "Why?" },
      { kind: "step", id: `turn-${turn}:1`, turnId: `turn-${turn}` },
      {
        kind: "reply-text",
        id: `turn-${turn}:2`,
        turnId: `turn-${turn}`,
        text: "a".repeat(length),
      },
    ]).flat(),
    turns: Array.from({ length: turns }, (_, turn) => ({ id: `turn-${turn}` })),
    requests: [],
    head: null,
    hasMore: false,
    seq: 0,
    stale: false,
  }) as unknown as ChatTimeline;

it("takes whole turns from the end until they fill the view", () => {
  // Each turn counts as 48px for its message and 264px for its reply.
  const frame = turnsThatFill(chat(20, 1_000), 700);
  expect(frame.turns.map(({ id }) => id)).toEqual(["turn-17", "turn-18", "turn-19"]);
  expect(frame.items[0]?.id).toBe("turn-17:0");
  expect(frame.items).toHaveLength(9);
  expect(frame.hasMore).toBe(true);
});

it("draws the whole chat when it doesn't fill the view", () => {
  const short = chat(2, 100);
  expect(turnsThatFill(short, 700)).toBe(short);
});

it("keeps a turn whole when its reply alone fills the view", () => {
  const frame = turnsThatFill(chat(3, 20_000), 700);
  expect(frame.items.map(({ id }) => id)).toEqual(["turn-2:0", "turn-2:1", "turn-2:2"]);
});
