// Loads a chat and follows its live stream through the app's host.
import type { ChatsEvent, TimelineWindow } from "../contract";
import { isChatsEvent, isThreadAnswer, isTimelineWindow } from "../contract/guards";
import type { ChatsHost } from "./host";
import {
  chatsEventsQuery,
  fromRow,
  oldestRowId,
  timelineFromWindow,
  withOlderItems,
  type ChatTimeline,
} from "./timeline";

const LARGEST_WINDOW = 200;

const chatPath = (threadId: string) => `/chats/threads/${encodeURIComponent(threadId)}`;

/**
 * Load the chat's head and newest 50 items. With `backTo`, fetch up to 200 older items
 * at a time and return the chat starting at `backTo`. An unknown ID returns the whole chat.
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
  return backTo === null ? timeline : fromRow(timeline, backTo);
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
 * Read `last()` each time the stream opens and resume after that event to avoid gaps and minimize
 * repeats. Browser retries send the last event ID, which the API also honors. Ignore invalid
 * events.
 */
export function followChat(
  host: ChatsHost,
  threadId: string,
  last: () => Pick<ChatTimeline, "seq" | "start"> | null,
  onEvent: (event: ChatsEvent) => void,
  onConnection?: (open: boolean) => void,
): { close(): void } {
  return host.follow(
    () => {
      const held = last();
      return `/chats/events?${chatsEventsQuery(new Map([[threadId, held?.seq ?? 0]]), held?.start)}`;
    },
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
