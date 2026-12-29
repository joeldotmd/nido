import { fromRow, type ChatTimeline } from "@nido/chats/client";
import type { WorkspaceTab } from "../nido/workspace-context";

type KeptChat = { tabId: string; timeline: ChatTimeline };

/** Limit memory use by reloading less recent chats on return. */
const MOST_CHATS = 5;
/** Match the number of rows the server sends when a chat opens at the end. */
const NEWEST_ROWS = 50;

const chats = new Map<string, KeptChat>();
const keyOf = (nestId: string, chatId: string) => `${nestId}:${chatId}`;

/**
 * The tab ID stays the same when another item replaces the chat, so Back can restore its rows.
 */
export function keepChat(
  nestId: string,
  chatId: string,
  tab: Pick<WorkspaceTab, "id">,
  timeline: ChatTimeline,
): void {
  const key = keyOf(nestId, chatId);
  // Reinsert the chat to move it to the end of the map, leaving the oldest first.
  chats.delete(key);
  chats.set(key, { tabId: tab.id, timeline });
  const [oldest] = chats.keys();
  if (chats.size > MOST_CHATS && oldest !== undefined) chats.delete(oldest);
}

/** The chat as it was left, or null once its tab has closed. */
export function keptChat(
  nestId: string,
  chatId: string,
  openTabs: readonly Pick<WorkspaceTab, "id">[],
): ChatTimeline | null {
  const key = keyOf(nestId, chatId);
  const kept = chats.get(key);
  if (!kept) return null;
  if (openTabs.some(({ id }) => id === kept.tabId)) return kept.timeline;
  chats.delete(key);
  return null;
}

/** Skip rendering older rows when the chat reopens at the end. */
export function newestRows(timeline: ChatTimeline): ChatTimeline {
  const first = timeline.items.at(-NEWEST_ROWS);
  return first ? fromRow(timeline, first.id) : timeline;
}

/** Clears saved rows between tests. */
export function resetKeptChats(): void {
  chats.clear();
}
