// Loads a chat and follows its live stream through the app's host.
import type { ChatsEvent } from "../contract";
import { isChatsEvent, isThreadAnswer, isTimelineWindow } from "../contract/guards";
import type { ChatsHost } from "./host";
import { chatsEventsQuery, timelineFromWindow, type ChatTimeline } from "./timeline";

/** The chat's head and its newest window. */
export async function loadChat(
  host: ChatsHost,
  threadId: string,
  signal: AbortSignal,
): Promise<ChatTimeline> {
  const chat = `/chats/threads/${encodeURIComponent(threadId)}`;
  const [{ thread }, window] = await Promise.all([
    host.get(chat, isThreadAnswer, signal),
    host.get(`${chat}/timeline`, isTimelineWindow, signal),
  ]);
  return timelineFromWindow(window, thread);
}

/**
 * Read `seq()` each time the stream opens and resume after that event to avoid gaps and minimize
 * repeats. Browser retries send the last event ID, which the API also honors. Ignore invalid
 * events.
 */
export function followChat(
  host: ChatsHost,
  threadId: string,
  seq: () => number,
  onEvent: (event: ChatsEvent) => void,
  onConnection?: (open: boolean) => void,
): { close(): void } {
  return host.follow(
    () => `/chats/events?${chatsEventsQuery(new Map([[threadId, seq()]]))}`,
    {
      chats(data) {
        let event: unknown;
        try {
          event = JSON.parse(data);
        } catch {
          return;
        }
        if (isChatsEvent(event)) onEvent(event);
      },
    },
    onConnection,
  );
}
