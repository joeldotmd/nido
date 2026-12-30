import { describe, expect, test } from "bun:test";
import { createOutbox, isUnsentMessages, type UnsentMessage } from "./outbox";

function memory() {
  let kept: readonly UnsentMessage[] = [];
  return {
    read: () => kept,
    write: (messages: readonly UnsentMessage[]) => {
      kept = messages;
      return true;
    },
  };
}
const message = (key: string, chatId = "chat") => ({ chatId, key, text: `Text ${key}` });
const offline = new Error("offline");
const refusal = (error: unknown) =>
  error === offline ? null : error instanceof Error ? error.message : "Unknown error.";

describe("the outbox", () => {
  test("pauses on a missing response and resumes in order with the same key", async () => {
    const outbox = createOutbox(memory());
    for (const key of ["a", "b", "c"]) outbox.add(message(key));
    const tried: string[] = [];
    let online = false;
    const send = async ({ key }: UnsentMessage) => {
      tried.push(key);
      if (!online && key === "b") throw offline;
    };
    expect(await outbox.flush(send, refusal)).toBe(false);
    expect(outbox.messages().map(({ key }) => key)).toEqual(["b", "c"]);
    online = true;
    expect(await outbox.flush(send, refusal)).toBe(true);
    expect(tried).toEqual(["a", "b", "b", "c"]);
    expect(outbox.messages()).toEqual([]);
  });

  test("keeps the refused message and reason, then sends the next message", async () => {
    const outbox = createOutbox(memory());
    outbox.add(message("a"));
    outbox.add(message("b"));
    const send = async ({ key }: UnsentMessage) => {
      if (key === "a") throw new Error("Chat not found.");
    };
    expect(await outbox.flush(send, refusal)).toBe(true);
    expect(outbox.messages()).toEqual([{ ...message("a"), failure: "Chat not found." }]);
    const again: string[] = [];
    await outbox.flush(async ({ key }) => again.push(key), refusal);
    expect(again).toEqual([]);
  });

  test("sends each message once even if flushes overlap and more messages arrive", async () => {
    const outbox = createOutbox(memory());
    outbox.add(message("a"));
    const sent: string[] = [];
    let answer = () => {};
    const send = ({ key }: UnsentMessage) => {
      sent.push(key);
      return new Promise<void>((resolve) => (answer = resolve));
    };
    const first = outbox.flush(send, refusal);
    const second = outbox.flush(send, refusal);
    expect(outbox.sending()).toBe("a");
    outbox.add(message("b"));
    answer();
    await Bun.sleep(0);
    answer();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(sent).toEqual(["a", "b"]);
    expect(outbox.sending()).toBeNull();
  });

  test("returns false and leaves the outbox empty if saving fails", () => {
    const outbox = createOutbox({ read: () => [], write: () => false });
    expect(outbox.add(message("a"))).toBe(false);
    expect(outbox.messages()).toEqual([]);
  });

  test("keeps a message another window added", () => {
    const storage = memory();
    const [one, two] = [createOutbox(storage), createOutbox(storage)];
    expect(one.messages()).toEqual([]);
    two.add(message("b"));
    one.add(message("a"));
    expect(one.messages().map(({ key }) => key)).toEqual(["b", "a"]);
  });

  test("rejects stored data that isn't an array or lacks a failure field", () => {
    expect(isUnsentMessages([{ ...message("a"), failure: null }])).toBe(true);
    expect(isUnsentMessages([message("a")])).toBe(false);
    expect(isUnsentMessages({})).toBe(false);
  });
});
