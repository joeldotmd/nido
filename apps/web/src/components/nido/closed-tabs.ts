import { isRecord } from "@nido/ui";
import type { WorkspaceTab } from "./workspace-context";

/** A closed tab, with its place in the row when it closed. */
export type ClosedTab<Tab = WorkspaceTab> = Tab & { place: number };

/** What one close put away: one tab or a group, which one reopen brings back together. */
export type ClosedEntry<Tab = WorkspaceTab> = {
  /** In row order. */
  tabs: ClosedTab<Tab>[];
  /** The tab that was current when they closed, if it was one of them. */
  current: string | null;
  /** When they closed, in milliseconds since 1970. */
  closedAt: number;
};

/** A Nest remembers this many closes; a group counts once. */
export const MAX_CLOSED = 20;

/** Checks one saved tab; `use-workspace-tabs.ts` owns the open tabs' check. */
export function isClosedList<Tab>(
  value: unknown,
  isTab: (tab: unknown) => tab is Tab,
): value is ClosedEntry<Tab>[] {
  const isClosedTab = (tab: unknown): tab is ClosedTab<Tab> =>
    isRecord(tab) &&
    typeof tab.place === "number" &&
    Number.isInteger(tab.place) &&
    tab.place >= 0 &&
    isTab(tab);
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        isRecord(entry) &&
        Array.isArray(entry.tabs) &&
        entry.tabs.length > 0 &&
        entry.tabs.every(isClosedTab) &&
        (entry.current === null || typeof entry.current === "string") &&
        typeof entry.closedAt === "number",
    )
  );
}

/**
 * What closing the tabs keyed in `closing` puts away, with their places in `tabs`. `current` is
 * kept as given, so pass it only when the current tab is one of them.
 */
export function closedEntry(
  tabs: WorkspaceTab[],
  closing: ReadonlySet<string>,
  current: string | null,
  time: number,
): ClosedEntry {
  return {
    tabs: tabs.flatMap((tab, place) => (closing.has(tab.key) ? [{ ...tab, place }] : [])),
    current,
    closedAt: time,
  };
}

/** `closed`, newest first, with `entry` added and only the newest `MAX_CLOSED` kept. */
export function rememberClosed(closed: ClosedEntry[], entry: ClosedEntry): ClosedEntry[] {
  return [entry, ...closed].slice(0, MAX_CLOSED);
}

/** Adds `entry` behind every close in `closed`, so the reopens still waiting come first. */
export function rememberBehind(closed: ClosedEntry[], entry: ClosedEntry): ClosedEntry[] {
  return [...closed, entry].slice(0, MAX_CLOSED);
}

/**
 * Takes the closed tab whose own ID is `id`, and forgets its close once no tab of it is left. Null
 * when no close remembers it.
 */
export function takeClosedTab(
  closed: ClosedEntry[],
  id: string,
): { tab: ClosedTab; rest: ClosedEntry[] } | null {
  for (const [index, entry] of closed.entries()) {
    const tab = entry.tabs.find((remembered) => remembered.id === id);
    if (!tab) continue;
    const tabs = entry.tabs.filter((remembered) => remembered !== tab);
    const rest =
      tabs.length > 0 ? closed.with(index, { ...entry, tabs }) : closed.toSpliced(index, 1);
    return { tab, rest };
  }
  return null;
}

/** An entry's tabs that aren't open again; its item may have a tab again since. */
const stillClosed = (entry: ClosedEntry, tabs: WorkspaceTab[]) =>
  entry.tabs.filter((closed) => !tabs.some((open) => open.key === closed.key));

export const canReopen = (closed: ClosedEntry[], tabs: WorkspaceTab[]) =>
  closed.some((entry) => stillClosed(entry, tabs).length > 0);

/**
 * The newest close with a tab still closed, and `rest`, what stays remembered once it's reopened.
 * Closes whose tabs are all open again are skipped and forgotten.
 */
export function nextReopen(
  closed: ClosedEntry[],
  tabs: WorkspaceTab[],
): { entry: ClosedEntry; rest: ClosedEntry[] } | null {
  const index = closed.findIndex((entry) => stillClosed(entry, tabs).length > 0);
  return index === -1 ? null : { entry: closed[index]!, rest: closed.slice(index + 1) };
}

/**
 * Puts `entry`'s tabs back at their old places; tabs already open stay as they are. `show` is the
 * tab that was current when they closed, else the one used last, marked used at `time`. Only `room`
 * come back, the ones used last first, and always at least one.
 */
export function restoreTabs(
  tabs: WorkspaceTab[],
  entry: ClosedEntry,
  room: number,
  time: number,
): { tabs: WorkspaceTab[]; reopened: WorkspaceTab[]; show: WorkspaceTab } {
  const back = stillClosed(entry, tabs)
    .toSorted((left, right) => (right.usedAt ?? 0) - (left.usedAt ?? 0))
    .slice(0, Math.max(room, 1));
  const showKey = (
    back.find((tab) => tab.key === entry.current) ??
    back.reduce((last, tab) => ((tab.usedAt ?? 0) >= (last.usedAt ?? 0) ? tab : last))
  ).key;
  const restored = [...tabs];
  const reopened: WorkspaceTab[] = [];
  // In row order, so each tab's place counts the tabs before it that come back too.
  for (const { place, ...closed } of back.toSorted((left, right) => left.place - right.place)) {
    const tab = closed.key === showKey ? { ...closed, usedAt: time } : closed;
    restored.splice(Math.min(place, restored.length), 0, tab);
    reopened.push(tab);
  }
  return { tabs: restored, reopened, show: reopened.find((tab) => tab.key === showKey)! };
}
