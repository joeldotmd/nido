import { useCallback, useEffect, useRef, useState } from "react";
import { isIconRoleId } from "@nido/core/icon-roles";
import type { NidoSettings } from "@nido/core/settings-contract";
import { isRecord } from "@nido/ui";
import { readStored, writeStored } from "@/lib/browser-storage";
import {
  canReopen,
  closedEntry,
  isClosedList,
  nextReopen,
  rememberBehind,
  rememberClosed,
  restoreTabs,
  takeClosedTab,
} from "./closed-tabs";
import {
  FIXED_TAB_KEYS,
  tabPanel,
  type PanelPosition,
  type TabTarget,
  type WorkspaceTab,
} from "./workspace-context";
import { isViewLayout } from "./view-layout-icons";
import type { NidoContentKind } from "./workspace-types";

const CONTENT_KINDS: readonly NidoContentKind[] = [
  "page",
  "project",
  "container",
  "file",
  "reference",
  "repository",
];

const PANEL_POSITIONS: readonly PanelPosition[] = ["main", "left", "right"];

/** A tab as saved; tabs saved before tabs had their own ID have none. */
type SavedTab = Omit<WorkspaceTab, "id"> & { id?: string };

const isTab = (value: unknown): value is SavedTab =>
  isRecord(value) &&
  (value.id === undefined || typeof value.id === "string") &&
  typeof value.key === "string" &&
  typeof value.label === "string" &&
  CONTENT_KINDS.some((kind) => kind === value.kind) &&
  (value.icon === undefined || (typeof value.icon === "string" && isIconRoleId(value.icon))) &&
  (value.layout === undefined || isViewLayout(value.layout)) &&
  (typeof value.path === "string" || value.path === null) &&
  (value.canContain === undefined || typeof value.canContain === "boolean") &&
  typeof value.href === "string" &&
  (value.usedAt === undefined || typeof value.usedAt === "number") &&
  (value.panel === undefined || PANEL_POSITIONS.some((panel) => panel === value.panel));

const isTabList = (value: unknown): value is SavedTab[] =>
  Array.isArray(value) && value.every(isTab);

const isClosedEntries = (value: unknown) => isClosedList(value, isTab);

/**
 * A new tab's own ID. `crypto.randomUUID()` needs a secure context, which Nido on a computer's
 * network address over HTTP isn't.
 */
export function newTabId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const withId = <Tab extends SavedTab>(tab: Tab): Tab & { id: string } =>
  tab.id === undefined ? { ...tab, id: newTabId() } : { ...tab, id: tab.id };

/**
 * A saved tab's key as it is now. Tabs saved before `FIXED_TAB_KEYS` were keyed by the page's
 * name, such as "projects", with no path; an item's tab always has a path.
 */
function keyOfSaved(tab: Pick<SavedTab, "key" | "path">): string {
  if (tab.path !== null) return tab.key;
  return Object.entries(FIXED_TAB_KEYS).find(([name]) => name === tab.key)?.[1] ?? tab.key;
}

/** Check both old keys and require a missing path so an item named “pages” keeps its tab. */
const isPagesListTab = (tab: Pick<SavedTab, "key" | "path">) =>
  tab.path === null && (tab.key === "/pages" || tab.key === "pages");

/** Saved tabs as they're used now: each with its own ID and its current key. */
const loaded = <Tab extends SavedTab>(tabs: readonly Tab[]): (Tab & { id: string })[] =>
  tabs.filter((tab) => !isPagesListTab(tab)).map((tab) => withId({ ...tab, key: keyOfSaved(tab) }));

const sameTab = (left: WorkspaceTab, right: WorkspaceTab) =>
  left.label === right.label &&
  left.kind === right.kind &&
  left.icon === right.icon &&
  left.layout === right.layout &&
  left.path === right.path &&
  left.canContain === right.canContain &&
  left.href === right.href;

/**
 * Whether `tab` is the page an open just asked for: the same ID, or the same path. The page has
 * just loaded at that path, so the path is fresh.
 */
function isRequested(tab: Pick<WorkspaceTab, "key" | "path">, target: TabTarget): boolean {
  if (target.id != null && tab.key === target.id) return true;
  return target.path !== undefined && tab.path === target.path;
}

/**
 * Whether an open tab already shows the item a target names. An item's tab is keyed by its ID,
 * or by its path while it has none (a key that isn't the path is an ID; the Projects tab has no
 * path). With an ID, only the ID counts; without one, only a tab without one at that path, since
 * a tab's path is only as fresh as the last time it showed.
 */
export function showsTarget(tab: Pick<WorkspaceTab, "key" | "path">, target: TabTarget): boolean {
  if (target.id != null) return tab.key === target.id;
  return target.path !== undefined && tab.key === target.path && tab.path === target.path;
}

/**
 * The tabs once `tab` shows. A tab that already shows the item is brought up to date, and keeps
 * its ID and when it was last used. Otherwise the item takes the current tab's place, keeping
 * that tab's ID, or gets a new tab after it, with `tab`'s ID, when one was asked for or there's no
 * current tab.
 */
export function placeTab(
  tabs: WorkspaceTab[],
  tab: WorkspaceTab,
  currentKey: string | null,
  newTab: boolean,
): WorkspaceTab[] {
  const existing = tabs.findIndex((open) => open.key === tab.key);
  if (existing !== -1) {
    const open = tabs[existing]!;
    return sameTab(open, tab)
      ? tabs
      : tabs.with(existing, { ...tab, id: open.id, usedAt: open.usedAt });
  }
  const current = currentKey === null ? -1 : tabs.findIndex((open) => open.key === currentKey);
  if (current !== -1 && !newTab) return tabs.with(current, { ...tab, id: tabs[current]!.id });
  return current === -1
    ? [...tabs, tab]
    : [...tabs.slice(0, current + 1), tab, ...tabs.slice(current + 1)];
}

/**
 * The tabs that close so `tabs` fits `limit` (`editor.tabLimit`; 0 means no limit): the ones used
 * longest ago, never one keyed in `kept`. Tabs saved without a time count as used before every
 * other, and among those the leftmost closes first. Fewer close when `kept` leaves too few.
 */
export function tabsOverLimit(
  tabs: WorkspaceTab[],
  limit: number,
  kept: ReadonlySet<string>,
): WorkspaceTab[] {
  if (limit <= 0 || tabs.length <= limit) return [];
  return tabs
    .filter((tab) => !kept.has(tab.key))
    .toSorted((left, right) => (left.usedAt ?? 0) - (right.usedAt ?? 0))
    .slice(0, tabs.length - limit);
}

const without = (tabs: WorkspaceTab[], closing: ReadonlySet<string>) =>
  tabs.filter((tab) => !closing.has(tab.key));

/** `tabs` with the tab keyed `key` marked as used at `time`. */
export function markUsed(tabs: WorkspaceTab[], key: string, time: number): WorkspaceTab[] {
  const index = tabs.findIndex((open) => open.key === key);
  return index === -1 ? tabs : tabs.with(index, { ...tabs[index]!, usedAt: time });
}

/**
 * The tab to show once the current one closes: the one used last. Tabs saved without a time count
 * as used before every other, and among those the last in the row wins.
 */
export function tabAfterClose(rest: WorkspaceTab[]): WorkspaceTab | null {
  let next: WorkspaceTab | null = null;
  for (const tab of rest) {
    if (next === null || (tab.usedAt ?? 0) >= (next.usedAt ?? 0)) next = tab;
  }
  return next;
}

/**
 * The tabs in the order the keys that switch tabs go through them (`editor.tabSwitchOrder`): the
 * tabs row's order, or the tab keyed `current` first, then the others from the one used last.
 * Tabs saved without a time count as used before every other, and among those the last in the row
 * comes first, as for `tabAfterClose`.
 */
export function tabSwitchOrder(
  tabs: WorkspaceTab[],
  current: string | null,
  order: NidoSettings["editor.tabSwitchOrder"],
): WorkspaceTab[] {
  if (order === "row-order") return tabs;
  const shown = tabs.filter((tab) => tab.key === current);
  const rest = tabs
    .filter((tab) => tab.key !== current)
    .toReversed()
    .toSorted((left, right) => (right.usedAt ?? 0) - (left.usedAt ?? 0));
  return [...shown, ...rest];
}

/**
 * The tab beside the one keyed `key` in `tabs` once the tabs keyed in `closing` close: the nearest
 * one to its right, else the nearest to its left. Null when `key` isn't open or no tab stays.
 */
export function tabBeside(
  tabs: WorkspaceTab[],
  key: string,
  closing: ReadonlySet<string>,
): WorkspaceTab | null {
  const index = tabs.findIndex((tab) => tab.key === key);
  if (index === -1) return null;
  const stays = (tab: WorkspaceTab) => !closing.has(tab.key);
  return tabs.slice(index + 1).find(stays) ?? tabs.slice(0, index).findLast(stays) ?? null;
}

/**
 * A Nest's open tabs, outside the address and remembered per Nest by this window, so two windows
 * on the same Nest never overwrite each other's tabs. A new window starts from the tabs of the
 * window used last. Each tab has its own ID (`WorkspaceTab.id`), kept when it's closed and
 * reopened. The current tab is the last one whose address showed (`showActive`, from the shell).
 * An open (`beginOpen`) notes it; when its page shows, the page takes that tab's place, or a new
 * tab after it when asked for. An address without a tab that fails to load (`showNoTab`) leaves
 * no current tab. A page shown any other way (Back, Forward) goes to the tab its step in history
 * notes (`stepTab`): that tab while it's open; else the closed tab comes back at its place, or,
 * once it's no longer remembered, opens anew after the current tab, with the same ID, so its
 * other steps find it. A step with no note takes the current tab's place. An item that already
 * has a tab only brings that tab up to date. A tab follows its page's address
 * as it changes. Each tab notes when it was last current, so closing the current tab (`closeTabs`)
 * shows the tab used last, or the tab beside it in row order (`editor.tabAfterClose`). While the
 * keys that switch tabs go through them (`beginSwitch`), the tabs they pass aren't noted; the tab
 * they stop on is, once they end (`endSwitch`) or a close or reopen comes first.
 *
 * Each close is remembered with its tabs (`closed`), the newest `MAX_CLOSED` of them, and kept with
 * the open tabs. A reopen (`reopenTabs`) brings back the newest close's tabs at their old places.
 * Its tab whose page fails to load closes again, so a reopened item that's gone makes no tab.
 *
 * Past `limit` (`editor.tabLimit`; 0 means no limit), a new tab or a reopen closes the tabs used
 * longest ago until the tabs fit, never the tabs that open, which are current or come back with
 * it. The tab current before may close, so at a limit of 1 one tab stays. Those close together, as
 * one close. A new tab's are remembered as the newest close; a reopen's behind the closes still
 * waiting, so the next reopen goes on to older closes. A lower limit closes nothing until then.
 */
export function useWorkspaceTabs(nestId: string, limit = 0) {
  const storageKey = `nido.tabs.${nestId}`;
  const closedKey = `nido.closedTabs.${nestId}`;
  // A window's closed tabs come with its open tabs, from the same window.
  const [saved] = useState(() => {
    const own = readStored(storageKey, isTabList, "sessionStorage");
    const area = own ? "sessionStorage" : "localStorage";
    const closed = readStored(closedKey, isClosedEntries, area) ?? [];
    return {
      tabs: loaded(own ?? readStored(storageKey, isTabList) ?? []),
      closed: closed
        .map((entry) => {
          const current = entry.tabs.find((tab) => tab.key === entry.current);
          return {
            ...entry,
            tabs: loaded(entry.tabs),
            current: current ? keyOfSaved(current) : entry.current,
          };
        })
        .filter((entry) => entry.tabs.length > 0),
    };
  });
  const [tabs, setTabs] = useState(saved.tabs);
  const [closed, setClosed] = useState(saved.closed);
  // The shell's current tab, and the open waiting for its page: what to show and where from.
  const activeKey = useRef<string | null>(null);
  const pendingOpen = useRef<{ target: TabTarget; newTab: boolean; from: string | null } | null>(
    null,
  );
  const openTabs = useRef(tabs);
  // The tab last marked as used, so showing the same tab again doesn't mark it over and over.
  const usedKey = useRef<string | null>(null);
  const closedTabs = useRef(closed);
  // A reopened tab until its page shows, closed again if the page fails to load instead.
  const reopening = useRef<Pick<WorkspaceTab, "key" | "href"> | null>(null);
  const tabLimit = useRef(limit);
  // The keys that switch tabs are going through them, so a tab that shows isn't used yet.
  const switching = useRef(false);

  useEffect(() => {
    tabLimit.current = limit;
  }, [limit]);

  useEffect(() => {
    openTabs.current = tabs;
    closedTabs.current = closed;
    writeStored(storageKey, tabs, "sessionStorage");
    writeStored(closedKey, closed, "sessionStorage");
    // The browser's copy is only where a new window starts. Every change writes it, a reload
    // included, since showing a tab marks it as used, so it's the window used last.
    writeStored(storageKey, tabs);
    writeStored(closedKey, closed);
  }, [storageKey, closedKey, tabs, closed]);

  /** The tabs keyed in `closing` close: their items may get a tab again, which is then used anew. */
  const forget = useCallback((closing: ReadonlySet<string>) => {
    if (usedKey.current !== null && closing.has(usedKey.current)) usedKey.current = null;
    if (reopening.current !== null && closing.has(reopening.current.key)) {
      reopening.current = null;
    }
  }, []);

  /**
   * A page shows, and takes its tab's place (`placeTab`), or the place of the tab its step in
   * history notes, `stepTab`. Returns that tab's ID; the closed tab it brought back, if any; and,
   * when it's a new tab past the limit, the tabs used longest ago, which close, the tab it came
   * from too.
   */
  const showTab = useCallback(
    (
      tab: Omit<WorkspaceTab, "id">,
      stepTab: string | null = null,
    ): { id: string; reopened: WorkspaceTab | null; closed: WorkspaceTab[] } => {
      // An open is only for the page it named; any other page that shows first drops it.
      const pending = pendingOpen.current;
      pendingOpen.current = null;
      const requested = pending !== null && isRequested(tab, pending.target);
      const open = openTabs.current;
      const noted = requested || stepTab === null ? null : stepTab;
      const stepOwner = noted === null ? undefined : open.find((owner) => owner.id === noted);
      // A step of a closed tab, whose item has no tab of its own.
      const closedStep =
        noted !== null && !stepOwner && !open.some((owner) => owner.key === tab.key);
      const taken = closedStep ? takeClosedTab(closedTabs.current, noted) : null;
      const from = requested ? pending.from : (stepOwner?.key ?? activeKey.current);
      const newTab = requested ? pending.newTab : closedStep;
      const shown = { ...tab, id: closedStep ? noted : newTabId() };
      const place = (tabs: WorkspaceTab[]) =>
        taken
          ? tabs.toSpliced(Math.min(taken.tab.place, tabs.length), 0, shown)
          : placeTab(tabs, shown, from, newTab);
      activeKey.current = tab.key;
      const reopened = reopening.current;
      if (reopened?.key === tab.key || reopened?.href === tab.href) reopening.current = null;
      const placed = place(open);
      const over =
        placed.length > open.length
          ? tabsOverLimit(placed, tabLimit.current, new Set([tab.key]))
          : [];
      const closing = new Set(over.map((closed) => closed.key));
      // A second open or close before the next render reads the tabs from here.
      openTabs.current = without(placed, closing);
      if (over.length > 0) forget(closing);
      if (taken || over.length > 0) {
        const rest = taken ? taken.rest : closedTabs.current;
        const remembered =
          over.length > 0
            ? rememberClosed(rest, closedEntry(placed, closing, null, Date.now()))
            : rest;
        closedTabs.current = remembered;
        setClosed(remembered);
      }
      setTabs((tabs) => without(place(tabs), closing));
      const id = openTabs.current.find((owner) => owner.key === tab.key)!.id;
      return { id, reopened: taken ? shown : null, closed: over };
    },
    [forget],
  );

  /** The tab keyed `key` is used now. */
  const markTabUsed = useCallback((key: string) => {
    if (usedKey.current === key) return;
    usedKey.current = key;
    const time = Date.now();
    // The limit closes the tabs used longest ago, from here, before the next render.
    openTabs.current = markUsed(openTabs.current, key, time);
    setTabs((open) => markUsed(open, key, time));
  }, []);

  /**
   * A tab's address shows: it's current, and used now unless the keys that switch tabs are going
   * through the tabs, and an open still waiting for another page is over.
   */
  const showActive = useCallback(
    (key: string) => {
      activeKey.current = key;
      pendingOpen.current = null;
      if (!switching.current) markTabUsed(key);
    },
    [markTabUsed],
  );

  /** The keys that switch tabs begin going through them. */
  const beginSwitch = useCallback(() => {
    switching.current = true;
  }, []);

  /**
   * The keys that switch tabs end on the tab keyed `key`, which is used now. Its page may not show
   * until after, when keys are let go quickly.
   */
  const endSwitch = useCallback(
    (key: string) => {
      if (!switching.current) return;
      switching.current = false;
      markTabUsed(key);
    },
    [markTabUsed],
  );

  /**
   * A close or a reopen while Alt is still held ends the switch on the tab shown, which is used
   * now, so the tab shown after it is used too, and letting go of Alt later changes nothing.
   */
  const stopSwitch = useCallback(() => {
    if (!switching.current) return;
    switching.current = false;
    if (activeKey.current !== null) markTabUsed(activeKey.current);
  }, [markTabUsed]);

  /**
   * `href` shows an error instead of a page. With no tab at that address (an open that failed),
   * there's no current tab, so a page shown some other way next gets a tab of its own. A waiting
   * open stays, so Try again still puts its page where it was asked for. A reopened tab at that
   * address whose page hasn't shown yet closes again.
   */
  const showNoTab = useCallback((href: string) => {
    const reopened = reopening.current;
    if (reopened?.href === href) {
      reopening.current = null;
      openTabs.current = openTabs.current.filter((open) => open.key !== reopened.key);
      if (usedKey.current === reopened.key) usedKey.current = null;
      setTabs((tabs) => tabs.filter((open) => open.key !== reopened.key));
    }
    if (!openTabs.current.some((open) => open.href === href)) activeKey.current = null;
  }, []);

  const beginOpen = useCallback((target: TabTarget, newTab: boolean) => {
    // A second open before the first page shows (a double-click) still comes from the same tab.
    pendingOpen.current = { target, newTab, from: activeKey.current };
  }, []);

  /**
   * Closes the tabs keyed `keys`, remembered as one close; returns null when none of them is open.
   * `shown` says whether the address shown is one of theirs. Then `next` is the tab to show
   * instead, current from now on: the tab keyed `then` when it stays open, else the one `order`
   * picks, the one used last or the one beside the current tab in the row, or null when none is
   * left. Closing tabs that aren't shown changes nothing else, so an open
   * still loading from a closed tab goes on, and its page gets a tab of its own.
   */
  const closeTabs = useCallback(
    (
      keys: readonly string[],
      shown: boolean,
      then?: string,
      order: NidoSettings["editor.tabAfterClose"] = "most-recent",
    ): { next: WorkspaceTab | null } | null => {
      stopSwitch();
      const closing = new Set(keys);
      const open = openTabs.current;
      if (!open.some((tab) => closing.has(tab.key))) return null;
      const rest = open.filter((tab) => !closing.has(tab.key));
      // A second close before the next render reads the tabs from here.
      openTabs.current = rest;
      forget(closing);
      const current =
        shown && activeKey.current !== null && closing.has(activeKey.current)
          ? activeKey.current
          : null;
      const entry = closedEntry(open, closing, current, Date.now());
      closedTabs.current = rememberClosed(closedTabs.current, entry);
      setClosed((remembered) => rememberClosed(remembered, entry));
      setTabs((tabs) => tabs.filter((tab) => !closing.has(tab.key)));
      if (!shown) return { next: null };
      // The tab shown next is the main panel's; a side panel's tabs stay where they are.
      const inMain = (tabs: WorkspaceTab[]) => tabs.filter((tab) => tabPanel(tab) === "main");
      const beside =
        order === "row-order" && activeKey.current !== null
          ? tabBeside(inMain(open), activeKey.current, closing)
          : null;
      const next =
        inMain(rest).find((tab) => tab.key === then) ?? beside ?? tabAfterClose(inMain(rest));
      activeKey.current = next?.key ?? null;
      return { next };
    },
    [forget, stopSwitch],
  );

  /**
   * Brings back the newest close's tabs that aren't open again, at their old places, and forgets
   * it; returns null when there's none. With a limit, only as many come back as fit, the ones used
   * last first, and always one. `show` is the tab to show, current from now on: the one that was
   * current when they closed, else the one of them used last. Past the limit, the tabs used longest
   * ago close (`closed`), but never one that came back; the tab that was current may.
   */
  const reopenTabs = useCallback((): {
    tabs: WorkspaceTab[];
    show: WorkspaceTab;
    closed: WorkspaceTab[];
  } | null => {
    stopSwitch();
    const open = openTabs.current;
    const next = nextReopen(closedTabs.current, open);
    if (!next) return null;
    const { entry, rest } = next;
    const limit = tabLimit.current;
    const room = limit > 0 ? limit - open.length : Infinity;
    const time = Date.now();
    const { tabs: restored, reopened, show } = restoreTabs(open, entry, room, time);
    const over = tabsOverLimit(restored, limit, new Set(reopened.map((tab) => tab.key)));
    const closing = new Set(over.map((tab) => tab.key));
    forget(closing);
    const remembered =
      over.length > 0 ? rememberBehind(rest, closedEntry(restored, closing, null, time)) : rest;
    // A second reopen or close before the next render reads the tabs from here.
    openTabs.current = without(restored, closing);
    closedTabs.current = remembered;
    // A side panel's tab comes back there, and the main panel's current tab stays.
    if (tabPanel(show) === "main") {
      activeKey.current = show.key;
      pendingOpen.current = null;
      reopening.current = { key: show.key, href: show.href };
    }
    setTabs((tabs) => without(restoreTabs(tabs, entry, room, time).tabs, closing));
    setClosed(remembered);
    return { tabs: reopened, show, closed: over };
  }, [forget, stopSwitch]);

  /** The address of the tab that already shows `target`, if one does. */
  const tabAddress = useCallback(
    (target: TabTarget) => openTabs.current.find((open) => showsTarget(open, target))?.href ?? null,
    [],
  );

  /** The open tab keyed `key`, as last shown; its name and path may have changed since. */
  const tabFor = useCallback(
    (key: string) => openTabs.current.find((open) => open.key === key) ?? null,
    [],
  );

  /**
   * A new tab for `tab` in the side panel at `panel`, at the end of the row, used now; returns its
   * ID and, past the limit, the tabs used longest ago, which close, never the current tab.
   */
  const holdTab = useCallback(
    (
      tab: Omit<WorkspaceTab, "id" | "panel" | "usedAt">,
      panel: Exclude<PanelPosition, "main">,
    ): { id: string; closed: WorkspaceTab[] } => {
      const time = Date.now();
      const held = { ...tab, id: newTabId(), panel, usedAt: time };
      const placed = [...openTabs.current, held];
      const kept = new Set([tab.key, ...(activeKey.current === null ? [] : [activeKey.current])]);
      const over = tabsOverLimit(placed, tabLimit.current, kept);
      const closing = new Set(over.map((closed) => closed.key));
      openTabs.current = without(placed, closing);
      if (over.length > 0) {
        forget(closing);
        const remembered = rememberClosed(
          closedTabs.current,
          closedEntry(placed, closing, null, time),
        );
        closedTabs.current = remembered;
        setClosed(remembered);
      }
      setTabs((tabs) => without([...tabs, held], closing));
      return { id: held.id, closed: over };
    },
    [forget],
  );

  /** Moves the tab keyed `key` to the panel at `panel`, keeping its place in the list. */
  const moveTab = useCallback((key: string, panel: PanelPosition) => {
    const move = (tabs: WorkspaceTab[]) =>
      tabs.map((tab) =>
        tab.key !== key ? tab : panel === "main" ? { ...tab, panel: undefined } : { ...tab, panel },
      );
    // A close or reopen before the next render reads the tabs from here.
    openTabs.current = move(openTabs.current);
    // The main panel's current tab moved away: an open from there comes from no tab, and the
    // main panel's next tab is current once it shows.
    if (panel !== "main" && activeKey.current === key) activeKey.current = null;
    setTabs(move);
  }, []);

  /**
   * The tab keyed `key` takes `tab`'s address, name, kind and path, as its page in a side panel
   * shows them, and keeps its ID, panel and when it was last used. A followed link may give it
   * another item, and so another key.
   */
  const updateTab = useCallback((key: string, tab: WorkspaceTab) => {
    const update = (tabs: WorkspaceTab[]) =>
      tabs.map((open) =>
        open.key === key ? { ...tab, id: open.id, panel: open.panel, usedAt: open.usedAt } : open,
      );
    openTabs.current = update(openTabs.current);
    setTabs(update);
  }, []);

  return {
    tabs,
    moveTab,
    holdTab,
    updateTab,
    canReopen: canReopen(closed, tabs),
    showTab,
    showActive,
    showNoTab,
    beginOpen,
    beginSwitch,
    endSwitch,
    closeTabs,
    reopenTabs,
    tabAddress,
    tabFor,
  };
}
