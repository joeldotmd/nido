// What you do in a chat, through the app's host.
import type {
  FolderCheckAnswer,
  FolderCheckBody,
  NewThreadAnswer,
  NewThreadBody,
  RequestAnswer,
  RequestAnswered,
  SendMessageAnswer,
  StopAnswer,
} from "../contract";
import {
  isFolderCheckAnswer,
  isNewThreadAnswer,
  isRequestAnswered,
  isSendMessageAnswer,
  isStopAnswer,
} from "../contract/guards";
import type { ChatsHost } from "./host";

const chatPath = (threadId: string) => `/chats/threads/${encodeURIComponent(threadId)}`;

/** A new key for a message, so a send tried again with it isn't sent twice. */
export const newMessageKey = () => {
  // Not `crypto.randomUUID()`: it needs a secure context, which Nido at a network address over
  // HTTP isn't.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `message-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
};

/**
 * Sends `text` to the chat under `key`. While the agent works, the server queues it after the turns
 * before it (`queued`).
 */
export function sendMessage(
  host: ChatsHost,
  threadId: string,
  key: string,
  text: string,
): Promise<SendMessageAnswer> {
  return host.post(`${chatPath(threadId)}/messages`, { key, text }, isSendMessageAnswer);
}

/** Use a fresh key for the retry and reuse it if the request needs to be sent again. */
export function retryTurn(
  host: ChatsHost,
  threadId: string,
  turnId: string,
  key: string,
): Promise<SendMessageAnswer> {
  return host.post(
    `${chatPath(threadId)}/turns/${encodeURIComponent(turnId)}/retry`,
    { key },
    isSendMessageAnswer,
  );
}

/** Answers a request the chat's turn waits on: allow once, or deny. */
export function answerRequest(
  host: ChatsHost,
  threadId: string,
  requestId: string,
  answer: RequestAnswer,
): Promise<RequestAnswered> {
  return host.post(
    `${chatPath(threadId)}/requests/${encodeURIComponent(requestId)}`,
    { answer },
    isRequestAnswered,
  );
}

/** Stops the turn the agent is working on; `turnId` null when there was none. */
export function stopChat(host: ChatsHost, threadId: string): Promise<StopAnswer> {
  return host.post(`${chatPath(threadId)}/stop`, {}, isStopAnswer);
}

/**
 * Checks a folder a new chat could work in: a path as typed, or a Nest path. It answers with the
 * folder as `startChat` takes it, or rejects with "There's no folder at that path."
 */
export function checkFolder(host: ChatsHost, body: FolderCheckBody): Promise<FolderCheckAnswer> {
  return host.post("/chats/folders", body, isFolderCheckAnswer);
}

/** Makes a chat in `body.folder` with its first message, which makes its transcript. */
export function startChat(host: ChatsHost, body: NewThreadBody): Promise<NewThreadAnswer> {
  return host.post("/chats/threads", body, isNewThreadAnswer);
}
