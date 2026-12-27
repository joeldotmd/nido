// Loads a chat and follows its live stream through the app's host.
import type { ChatsEvent, TimelineWindow } from "../contract";
import { isChatsEvent, isThreadAnswer, isTimelineWindow } from "../contract/guards";
import type { ChatsHost } from "./host";
import {
  chatsEventsQuery,
  oldestRowId,
  timelineFromWindow,
  withOlderItems,
  type ChatTimeline,
} from "./timeline";

const LARGEST_WINDOW = 200;

const chatPath = (threadId: string) => `/chats/threads/${encodeURIComponent(threadId)}`;

/**
 * Load the chat's head and newest 50 items. To restore a tab or recover from lost event
 * history, fetch up to 200 older items at a time (the server's limit) until we reach
 * `backTo`. An unknown row ID takes us all the way to the start of the chat.
 */
export async function loadChat(
  host: ChatsHost,
  threadId: string,
  signal: AbortSignal,
  backTo: string | null = null,
): Promise<ChatTimeline> {
  const chat = chatPath(threadId);
  const [{ thread }, window] = await Promise.all([
    host.get(chat, isThreadAnswer, signal),
    host.get(`${chat}/timeline`, isTimelineWindow, signal),
  ]);
  let timeline = timelineFromWindow(window, thread);
  while (backTo !== null && timeline.hasMore && !timeline.items.some(({ id }) => id === backTo)) {
    const before = oldestRowId(timeline);
    if (before === null) break;
    timeline = withOlderItems(
      timeline,
      await loadOlderWindow(host, threadId, before, signal, LARGEST_WINDOW),
    );
  }
  return timeline;
}

export function loadOlderWindow(
  host: ChatsHost,
  threadId: string,
  before: string,
  signal: AbortSignal,
  limit?: number,
): Promise<TimelineWindow> {
  const query = new URLSearchParams({ before });
  if (limit !== undefined) query.set("limit", String(limit));
  return host.get(`${chatPath(threadId)}/timeline?${query}`, isTimelineWindow, signal);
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
