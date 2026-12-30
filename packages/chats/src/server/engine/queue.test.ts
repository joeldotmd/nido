import { describe, expect, test } from "bun:test";
import { ChatsLimits, WaitingMessageSchema } from "../../contract";
import { movedFirst, waitingMessages } from "./queue";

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

  test("names the files of a message that is only a file", () => {
    const file = { id: crypto.randomUUID(), name: "loop.png", kind: "png" as const, size: 3 };
    const queue = [{ ...message(1, ""), files: [file] }];
    const waiting = waitingMessages({ queue, sent: [] });
    expect(waiting).toEqual([
      { ...message(1, ""), cut: false, files: [{ name: "loop.png", kind: "png" }] },
    ]);
    expect(WaitingMessageSchema.safeParse(waiting[0]).success).toBe(true);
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

test("movedFirst keeps a starting message in front and the others in order", () => {
  const queue = [1, 2, 3, 4].map((n) => message(n, `Message ${n}`));
  const [first, second, third, fourth] = queue;
  const sent = queue.map(({ key, turnId }) => ({ key, turnId, queued: true }));
  const moved = [first!, fourth!, second!, third!];
  const taken = new Set([first!.turnId]);
  expect(movedFirst({ queue, sent }, fourth!.turnId, taken)).toEqual(moved);
  expect(movedFirst({ queue, sent }, message(9, "Gone").turnId, taken)).toEqual(queue);
  // The first message had nothing ahead of it, but its turn hasn't started yet.
  sent[0]!.queued = false;
  expect(movedFirst({ queue, sent }, fourth!.turnId, new Set())).toEqual(moved);
  // A retry stays in front even without an entry in `sent`.
  const retry = { ...first!, retryOf: message(8, "Earlier").turnId };
  expect(
    movedFirst({ queue: [retry, second!, third!], sent: [] }, third!.turnId, new Set()),
  ).toEqual([retry, third!, second!]);
});
