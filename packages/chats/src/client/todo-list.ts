import type { TimelineItem, TurnRecord } from "../contract";

/** Where a reply's to-do list shows while the agent works: `chats.conversation.todoListPlacement`. */
export type TodoListPlacement = "in-reply" | "above-message-box" | "reply-and-strip";

/** How much of a long to-do list shows: `chats.conversation.todoListLength`. */
export type TodoListLength = "around-current" | "full" | "one-line";

export type TodoItem = Extract<TimelineItem, { kind: "plan" }>;
export type TodoEntry = TodoItem["entries"][number];

/** How many entries a long list shows around the current one, with `around-current`. */
export const TODO_LIST_SHOWN = 5;

/**
 * Return the zero-based index of the first step in progress, then fall back to the first
 * pending step or the last step. An empty list returns -1.
 */
export function currentEntry(entries: readonly TodoEntry[]): number {
  const working = entries.findIndex(({ status }) => status === "in-progress");
  if (working !== -1) return working;
  const next = entries.findIndex(({ status }) => status === "pending");
  return next === -1 ? entries.length - 1 : next;
}

/** "2 of 4 steps completed". */
export function todoHeading(entries: readonly TodoEntry[]): string {
  const done = entries.filter(({ status }) => status === "completed").length;
  return `${done} of ${entries.length} ${entries.length === 1 ? "step" : "steps"} completed`;
}

/**
 * Show up to five steps, centering the current step when possible.
 * `doneBefore` tells the list whether every hidden step above the window is complete.
 */
export function todoWindow(entries: readonly TodoEntry[]): {
  start: number;
  shown: readonly TodoEntry[];
  before: number;
  doneBefore: boolean;
} {
  if (entries.length <= TODO_LIST_SHOWN) {
    return { start: 0, shown: entries, before: 0, doneBefore: true };
  }
  const last = entries.length - TODO_LIST_SHOWN;
  const start = Math.min(Math.max(currentEntry(entries) - 2, 0), last);
  const above = entries.slice(0, start);
  return {
    start,
    shown: entries.slice(start, start + TODO_LIST_SHOWN),
    before: above.length,
    doneBefore: above.every(({ status }) => status === "completed"),
  };
}

/** Return the active reply’s list, or null if there is no active reply with a nonempty list. */
export function liveTodoList(
  items: readonly TimelineItem[],
  turns: readonly TurnRecord[],
): TodoItem | null {
  const running = turns.find(({ endedAt }) => endedAt === null);
  if (!running) return null;
  const list = items.find(
    (item): item is TodoItem => item.kind === "plan" && item.turnId === running.id,
  );
  return list && list.entries.length > 0 ? list : null;
}

/**
 * Move each nonempty list to the end of its reply by default. With `above-message-box`,
 * omit the active list until the reply ends because the page already shows it above the box.
 * With `reply-and-strip`, keep each list where the agent first sent it.
 */
export function placeTodoLists(
  items: readonly TimelineItem[],
  turns: readonly TurnRecord[],
  placement: TodoListPlacement,
): TimelineItem[] {
  const withEntries = items.filter((item) => item.kind !== "plan" || item.entries.length > 0);
  if (placement === "reply-and-strip") return withEntries;
  const running = turns.find(({ endedAt }) => endedAt === null)?.id;
  const lists = withEntries.filter((item) => item.kind === "plan");
  const rest: TimelineItem[] = withEntries.filter((item) => item.kind !== "plan");
  for (const list of lists) {
    if (placement === "above-message-box" && list.turnId === running) continue;
    const last = rest.findLastIndex((item) => item.turnId === list.turnId);
    rest.splice(last + 1, 0, list);
  }
  return rest;
}
