import { fromRow, type ChatTimeline } from "@nido/chats/client";
import type { WorkspaceTab } from "../nido/workspace-context";

/** `atEnd` says whether the newest row was in view. */
export type LeftChat = { timeline: ChatTimeline; atEnd: boolean };
type KeptChat = LeftChat & { nestId: string; tabId: string };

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
  left: LeftChat,
): void {
  const key = keyOf(nestId, chatId);
  // Reinsert the chat to move it to the end of the map, leaving the oldest first.
  chats.delete(key);
  chats.set(key, { nestId, tabId: tab.id, ...left });
  const [oldest] = chats.keys();
  if (chats.size > MOST_CHATS && oldest !== undefined) chats.delete(oldest);
}

/** The chat as it was left, or null once its tab has closed. */
export function keptChat(nestId: string, chatId: string): LeftChat | null {
  return chats.get(keyOf(nestId, chatId)) ?? null;
}

/** Drops the rows of the Nest's closed tabs, so a reopened tab loads its chat again. */
export function forgetClosedTabChats(nestId: string, openIds: ReadonlySet<string>): void {
  for (const [key, kept] of chats) {
    if (kept.nestId === nestId && !openIds.has(kept.tabId)) chats.delete(key);
  }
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
