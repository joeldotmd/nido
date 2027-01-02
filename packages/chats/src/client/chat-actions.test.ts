import { describe, expect, test } from "bun:test";
import type { ChatsHost } from "./host";
import {
  answerRequest,
  newMessageKey,
  sendMessage,
  stopChat,
  takeBackMessage,
  waitingText,
} from "./chat-actions";
import { KeySchema } from "../contract";

const thread = "CONV-000000000000000000000001";
const turnId = "00000000-0000-7000-8000-000000000001";

/** A host that records each post and answers with `answer`. */
function postingHost(answer: unknown) {
  const posted: { path: string; body: object }[] = [];
  const host: ChatsHost = {
    get: () => Promise.reject(new Error("Not used here")),
    postBytes: () => Promise.reject(new Error("Not used here")),
    patch: () => Promise.reject(new Error("Not used here")),
    delete: () => Promise.reject(new Error("Not used here")),
    follow: () => ({ close() {} }),
    fileUrl: (path) => path,
    pdfPicture: async () => null,
    openFile: () => {},
    itemAddress: () => "",
    post: async (path, body, guard) => {
      posted.push({ path, body });
      if (!guard(answer)) throw new Error(`Unexpected answer for ${path}`);
      return answer;
    },
  };
  return { host, posted };
}

describe("sending and stopping", () => {
  const message = { key: "message-1-abc", text: "Hello", files: [turnId] };

  test("posts the message key, text, and file IDs to the chat's messages endpoint", async () => {
    const { host, posted } = postingHost({ key: "message-1-abc", turnId, queued: false });
    const answer = await sendMessage(host, thread, message);
    expect(posted).toEqual([{ path: `/chats/threads/${thread}/messages`, body: message }]);
    expect(answer.turnId).toBe(turnId);
  });

  test("an answer that isn't a send's fails the send", async () => {
    const { host } = postingHost({ turnId });
    await expect(sendMessage(host, thread, message)).rejects.toThrow();
  });

  test("stops the chat's turn", async () => {
    const { host, posted } = postingHost({ turnId: null });
    expect(await stopChat(host, thread)).toEqual({ turnId: null });
    expect(posted).toEqual([{ path: `/chats/threads/${thread}/stop`, body: {} }]);
  });

  test("answers a request the turn waits on", async () => {
    const requestId = "00000000-0000-7000-8000-000000000002";
    const { host, posted } = postingHost({ requestId, answer: "deny" });
    expect(await answerRequest(host, thread, requestId, "deny")).toEqual({
      requestId,
      answer: "deny",
    });
    expect(posted).toEqual([
      { path: `/chats/threads/${thread}/requests/${requestId}`, body: { answer: "deny" } },
    ]);
  });

  test("uses the same message key to read and take back a waiting message", async () => {
    const asked: string[] = [];
    const answers =
      (method: string): ChatsHost["get"] =>
      async (path, guard) => {
        asked.push(`${method} ${path}`);
        const answer: unknown = { text: "Then run the tests" };
        if (!guard(answer)) throw new Error(`Unexpected answer for ${path}`);
        return answer;
      };
    const host: ChatsHost = {
      ...postingHost(null).host,
      get: answers("GET"),
      delete: (path, guard) => answers("DELETE")(path, guard, new AbortController().signal),
    };
    expect(await waitingText(host, thread, "message-1-abc")).toEqual({
      text: "Then run the tests",
    });
    await takeBackMessage(host, thread, "message-1-abc");
    const path = `/chats/threads/${thread}/queue/message-1-abc`;
    expect(asked).toEqual([`GET ${path}`, `DELETE ${path}`]);
  });

  test("each message gets a new key the server accepts", () => {
    const key = newMessageKey();
    expect(KeySchema.safeParse(key).success).toBe(true);
    expect(newMessageKey()).not.toBe(key);
  });

  test("makes keys without crypto.randomUUID, which a page over HTTP at a network address lacks", () => {
    const randomUUID = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      expect(KeySchema.safeParse(newMessageKey()).success).toBe(true);
    } finally {
      if (randomUUID) Object.defineProperty(crypto, "randomUUID", randomUUID);
      else Reflect.deleteProperty(crypto, "randomUUID");
    }
  });
});
