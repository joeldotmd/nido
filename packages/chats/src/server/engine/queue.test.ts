import { describe, expect, test } from "bun:test";
import { ChatsLimits, WaitingMessageSchema } from "../../contract";
import { waitingMessages } from "./queue";

const message = (n: number, text: string) => ({
  key: `message-key-${n}`,
  turnId: `0193a2b0-0000-7000-8000-00000000000${n}`,
  text,
});

describe("waitingMessages", () => {
  test("lists what waits in order, without a retry or a message that starts at once", () => {
    const first = message(1, "Starts at once");
    const queue = [
      first,
      message(2, "Second"),
      { ...message(3, "Again"), retryOf: first.turnId },
      message(4, "Fourth"),
    ];
    const sent = queue.map(({ key, turnId }) => ({ key, turnId, queued: key !== first.key }));
    expect(waitingMessages({ queue, sent })).toEqual([
      { ...message(2, "Second"), cut: false },
      { ...message(4, "Fourth"), cut: false },
    ]);
  });

  test("cuts a long text, never through a character", () => {
    const limit = ChatsLimits.waitingTextChars;
    const fits = "x".repeat(limit);
    const queue = [
      message(1, fits),
      message(2, `${fits}y`),
      message(3, `${"x".repeat(limit - 1)}👍 done`),
    ];
    const waiting = waitingMessages({ queue, sent: [] });
    expect(waiting.map(({ text, cut }) => [text, cut])).toEqual([
      [fits, false],
      [fits, true],
      ["x".repeat(limit - 1), true],
    ]);
    for (const each of waiting) expect(WaitingMessageSchema.safeParse(each).success).toBe(true);
  });
});
