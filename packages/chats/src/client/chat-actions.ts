// What you do in a chat, through the app's host.
import type {
  FolderCheckAnswer,
  FolderCheckBody,
  NewThreadAnswer,
  NewThreadBody,
  RequestAnswer,
  RequestAnswered,
  SendMessageAnswer,
  SendMessageBody,
  StopAnswer,
  WaitingMessageAnswer,
} from "../contract";
import {
  isFolderCheckAnswer,
  isNewThreadAnswer,
  isRequestAnswered,
  isSendMessageAnswer,
  isStopAnswer,
  isWaitingMessageAnswer,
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
 * Sends `message` to the chat under its key. While the agent works, the server queues it after the turns
 * before it (`queued`).
 */
export function sendMessage(
  host: ChatsHost,
  threadId: string,
  message: SendMessageBody,
): Promise<SendMessageAnswer> {
  return host.post(`${chatPath(threadId)}/messages`, message, isSendMessageAnswer);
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

const waitingPath = (threadId: string, key: string) =>
  `${chatPath(threadId)}/queue/${encodeURIComponent(key)}`;

/** Reads the full text without removing the message. Rejects if it has left the queue. */
export function waitingText(
  host: ChatsHost,
  threadId: string,
  key: string,
): Promise<WaitingMessageAnswer> {
  return host.get(waitingPath(threadId, key), isWaitingMessageAnswer, new AbortController().signal);
}

/**
 * Removes a waiting message and returns its full text. If the response is lost, retry with
 * the same key. The service returns the text again while it still has it in memory.
 */
export function takeBackMessage(
  host: ChatsHost,
  threadId: string,
  key: string,
): Promise<WaitingMessageAnswer> {
  return host.delete(waitingPath(threadId, key), isWaitingMessageAnswer);
}

/**
 * Sends this message next and stops the reply on screen if it's still running.
 * If the response is lost, retry with the same `turnId` to avoid stopping a later reply.
 */
export function sendMessageNow(
  host: ChatsHost,
  threadId: string,
  key: string,
  turnId: string | null,
): Promise<StopAnswer> {
  return host.post(`${waitingPath(threadId, key)}/send-now`, { turnId }, isStopAnswer);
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
 * Returns a folder path for `startChat`, using `~` for the home directory.
 * For Nest paths, "Folder not found." also covers paths that lead outside the Nest.
 */
export function checkFolder(host: ChatsHost, body: FolderCheckBody): Promise<FolderCheckAnswer> {
  return host.post("/chats/folders", body, isFolderCheckAnswer);
}

/** Makes a chat in `body.folder` with its first message, which makes its transcript. */
export function startChat(host: ChatsHost, body: NewThreadBody): Promise<NewThreadAnswer> {
  return host.post("/chats/threads", body, isNewThreadAnswer);
}
