import type { ChatSearchAnswer } from "../contract";
import { isChatSearchAnswer } from "../contract/guards";
import type { ChatsHost } from "./host";

/** Skip `after` matches of `words` and fetch up to 200 more from the chat, oldest first. */
export function searchChat(
  host: ChatsHost,
  threadId: string,
  words: string,
  after: number,
  signal: AbortSignal,
): Promise<ChatSearchAnswer> {
  const query = new URLSearchParams({ q: words, after: String(after) });
  const path = `/chats/threads/${encodeURIComponent(threadId)}/search?${query}`;
  return host.get(path, isChatSearchAnswer, signal);
}
