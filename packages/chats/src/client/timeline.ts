// A chat as the browser holds it: the loaded windows, kept up to date by live events.
// It imports types only, so the browser never loads zod through it.
import type {
  ChatsEvent,
  PendingRequest,
  ThreadHead,
  TimelineItem,
  TimelineWindow,
  TurnRecord,
} from "../contract";

export type ChatTimeline = {
  /** Oldest first, as the chat reads. */
  items: readonly TimelineItem[];
  turns: readonly TurnRecord[];
  requests: readonly PendingRequest[];
  /** Set once a `thread` event arrives; the chat's own route gives the first one. */
  head: ThreadHead | null;
  /** More rows are available before the row returned by `oldestRowId`. */
  hasMore: boolean;
  /** The last event number this holds; the stream continues after it. */
  seq: number;
  /** Identifies the service run that assigned `seq`. */
  start: string;
  /** The server no longer has the events after `seq`, so reload the chat back to the oldest row. */
  stale: boolean;
};

/** The chat as `window` (newest first, as the timeline route answers) has it. */
export function timelineFromWindow(
  window: TimelineWindow,
  head: ThreadHead | null = null,
): ChatTimeline {
  return {
    items: [...window.items].reverse(),
    turns: window.turns,
    requests: window.requests,
    head,
    hasMore: window.hasMore,
    seq: window.seq,
    start: window.start,
    stale: false,
  };
}

/**
 * If a window starts partway through a reply, the server may put its to-do list first.
 * Asking for rows before that list would skip the rows between it and the rest of the window.
 */
export function oldestRowId({ items }: ChatTimeline): string | null {
  return (items.find(({ kind }) => kind !== "plan") ?? items[0])?.id ?? null;
}

/**
 * Group the supplied reply text by turn ID, with a blank line between Markdown fragments.
 * Skip steps and turns without text. If the first rows are missing, the reply may be incomplete.
 */
export function replyTexts(items: readonly TimelineItem[]): ReadonlyMap<string | null, string> {
  const texts = new Map<string | null, string>();
  for (const item of items) {
    if (item.kind !== "reply-text" || item.text === "") continue;
    const before = texts.get(item.turnId);
    texts.set(item.turnId, before === undefined ? item.text : `${before}\n\n${item.text}`);
  }
  return texts;
}

/**
 * Prepend the older window to the current timeline so we keep live events that arrived
 * during the request. Its copy of a repeated to-do list puts the list back in order.
 */
export function withOlderItems(timeline: ChatTimeline, window: TimelineWindow): ChatTimeline {
  const items = [...window.items].reverse();
  const itemIds = new Set(items.map(({ id }) => id));
  const turnIds = new Set(timeline.turns.map(({ id }) => id));
  return {
    ...timeline,
    items: [...items, ...timeline.items.filter(({ id }) => !itemIds.has(id))],
    turns: [...window.turns.filter(({ id }) => !turnIds.has(id)), ...timeline.turns],
    hasMore: window.hasMore,
  };
}

/**
 * A reload can fetch rows above the saved row. The tab counts pixels from the top,
 * so it needs the same rows above the reader. Leave the chat intact if the row is missing.
 */
export function fromRow(timeline: ChatTimeline, rowId: string): ChatTimeline {
  const start = timeline.items.findIndex(({ id }) => id === rowId);
  const row = timeline.items[start];
  if (row === undefined || start === 0) return timeline;
  // Match the server when a reply starts partway through its steps, with its to-do list first.
  const list = timeline.items
    .slice(0, start)
    .find(({ kind, turnId }) => kind === "plan" && turnId === row.turnId);
  const items = timeline.items.slice(start);
  const turn = timeline.turns.findIndex(({ id }) => id === row.turnId);
  return {
    ...timeline,
    items: list ? [list, ...items] : items,
    // Even a turn with no rows would add a footer above the saved row.
    turns: timeline.turns.slice(Math.max(turn, 0)),
    hasMore: true,
  };
}

/** `list` with `entry` in the place of the one with its ID, or added at the end. */
function upsert<T extends { id: string }>(list: readonly T[], entry: T): readonly T[] {
  const at = list.findIndex(({ id }) => id === entry.id);
  if (at === -1) return [...list, entry];
  return list.with(at, entry);
}

/**
 * The chat after `event`. An event this already holds (its number isn't past `seq`) changes
 * nothing, so a stream that resumes a little early, or a window loaded while events arrived, never
 * shows anything twice. An event for another chat changes nothing either. A `resync` for this chat
 * still applies even if its number is lower. The service resets event numbers on restart.
 */
export function applyChatsEvent(timeline: ChatTimeline, event: ChatsEvent): ChatTimeline {
  if (event.seq <= timeline.seq && event.type !== "resync") return timeline;
  if (timeline.head !== null && event.thread !== timeline.head.id) return timeline;
  const next = { ...timeline, seq: event.seq };
  switch (event.type) {
    case "thread":
      return { ...next, head: event.head };
    case "turn":
      return { ...next, turns: upsert(timeline.turns, event.turn) };
    case "item":
      return { ...next, items: upsert(timeline.items, event.item) };
    case "text": {
      const at = timeline.items.findIndex(({ id }) => id === event.itemId);
      const item = timeline.items[at];
      if (item?.kind !== "reply-text" && item?.kind !== "thinking") return next;
      return {
        ...next,
        items: timeline.items.with(at, { ...item, text: item.text + event.append }),
      };
    }
    case "request":
      return { ...next, requests: upsert(timeline.requests, event.request) };
    case "request-closed":
      return { ...next, requests: timeline.requests.filter(({ id }) => id !== event.requestId) };
    case "resync":
      return { ...next, stale: true };
  }
}

/**
 * The live stream's query for these chats, each continuing after the number it was last at:
 * `threads=CONV-…,CONV-…&after=CONV-…:12,CONV-…:4`. Send the start ID that came with these event numbers.
 */
export function chatsEventsQuery(lastSeen: ReadonlyMap<string, number>, start?: string): string {
  const threads = [...lastSeen.keys()].join(",");
  const after = [...lastSeen].map(([thread, seq]) => `${thread}:${seq}`).join(",");
  return `threads=${threads}&after=${after}${start === undefined ? "" : `&start=${start}`}`;
}
