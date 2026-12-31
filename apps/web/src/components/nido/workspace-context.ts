import type { ItemSummary, NestSummary } from "@nido/core/content-contract";
import type { ViewLayout } from "@nido/core/fields-contract";
import type { IconRoleId } from "@nido/core/icon-roles";
import type { SidePanelPosition } from "@nido/ui";
import type { NavigateOptions } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import type { NidoContentKind } from "./workspace-types";

/** A panel that holds tabs: the main panel, or a side panel. */
export type PanelPosition = "main" | SidePanelPosition;

/** An open tab: what it shows and the address it goes back to. */
export type WorkspaceTab = {
  /**
   * The tab's own ID, unique across Nests, which it keeps whatever it shows, when it's closed and
   * reopened, and across reloads. Each step in history notes it, so Back and Forward show their
   * page in its tab.
   */
  id: string;
  /**
   * The item's ID, else its path; a page that isn't an item has its key in `FIXED_TAB_KEYS`, a
   * trashed item opened from the Trash has `trashedTabKey`, and a chat has `chatTabKey`.
   */
  key: string;
  label: string;
  kind: NidoContentKind;
  /**
   * The tab's own icon, in place of its kind's: the Trash's bin. Tabs saved before it existed have
   * none.
   */
  icon?: IconRoleId;
  /**
   * The first view determines the Collection icon on the workspace tab. Other items omit this
   * field.
   */
  layout?: ViewLayout;
  /** The item's Nest path, which the sidebar marks; null for Projects and the Trash. */
  path: string | null;
  /**
   * Whether the item can hold others, so new items go inside it: a folder, a Page in folder form,
   * a Project. False for one in the trash or gone. Tabs saved before it existed, and pages that
   * aren't items, have none.
   */
  canContain?: boolean;
  /** The address without the app's base, as the router reads it. */
  href: string;
  /**
   * When the tab was last current, in milliseconds since 1970, so a close can show the tab used
   * last. Tabs saved before it existed have none.
   */
  usedAt?: number;
  /** The panel that holds the tab. None means the main panel, as for tabs saved before it existed. */
  panel?: PanelPosition;
};

/** The panel that holds `tab`. */
export const tabPanel = (tab: Pick<WorkspaceTab, "panel">): PanelPosition => tab.panel ?? "main";

/**
 * The keys of the tabs that show a page that isn't an item. An item's key is its ID or its
 * Nest-relative path, and neither starts with "/", so no item can take one of these.
 */
export const FIXED_TAB_KEYS = {
  projects: "/projects",
  trash: "/trash",
} as const;

/** The key of a trashed item's tab, opened from the Trash: the entry's, under the Trash's own. */
export const trashedTabKey = (entryId: string) => `${FIXED_TAB_KEYS.trash}/${entryId}`;

/** The key of a chat's tab. It starts with "/", so no item can take it. */
export const chatTabKey = (chatId: string) => `/chats/${chatId}`;

/** The key of the New chat tab, which becomes its chat's tab once the first message makes it. */
export const NEW_CHAT_TAB_KEY = "/chats/new";

const FIXED_KEYS: readonly string[] = [...Object.values(FIXED_TAB_KEYS), NEW_CHAT_TAB_KEY];

/**
 * A tab's name in a sentence: in quotes, except Projects, Trash, and New chat, which the app
 * names. The key decides, so a page called "Trash" keeps its quotes.
 */
export const tabNameInSentence = ({ key, label }: Pick<WorkspaceTab, "key" | "label">) =>
  FIXED_KEYS.includes(key) ? label : `“${label}”`;

/**
 * The item a new tab is asked for: its ID, its path, or both; Projects is
 * `{ id: FIXED_TAB_KEYS.projects }`.
 */
export type TabTarget = { id?: string | null; path?: string };

export type WorkspaceContextValue = {
  nest: NestSummary;
  /** The Nest's address segment, `<name>-<id>`. */
  nestParam: string;
  /** Adds the shown page's tab, or brings its existing tab up to date, at the current address. */
  showTab(tab: Omit<WorkspaceTab, "id" | "href" | "usedAt">): void;
  /** Says the address `href` shows an error, not an item; see `useWorkspaceTabs`. */
  showNoTab(href: string): void;
  /** Notes an open of `target`, in a new tab or the current one; see `useOpenInWorkspace`. */
  beginOpen(target: TabTarget, newTab: boolean): void;
  /** The address of the tab that already shows `target`, kept with its mode, or null. */
  tabAddress(target: TabTarget): string | null;
  /**
   * Shows the tab another panel holds for `target` where it is, opening a side panel; returns
   * whether one does. In the main panel that's a side panel's tab; in a side panel's page, any
   * other tab. An item has one tab, so it's never drawn twice.
   */
  showHeldTab?(target: TabTarget): boolean;
  /**
   * Open `target` at `href`. If it already has a tab, "Open in new tab" (`newTab`) shows it
   * where it is. "Open in…" moves it to the chosen panel. For a new item, the main panel
   * follows the usual tab settings unless `newTab` requests a new tab. The right panel adds
   * a tab at the end of its row. This action is unavailable on phones.
   * Pass `item` when available so a new tab can show its name and icon before the page loads.
   */
  openInPanel?(
    target: TabTarget,
    href: string,
    panel: PanelPosition,
    newTab: boolean,
    item?: ItemSummary,
  ): void;
  /** The open tab keyed `key`, an item's ID or, while it has none, its path; else null. */
  tabFor(key: string): WorkspaceTab | null;
  /** Whether a closed tab can be reopened. */
  canReopenTabs: boolean;
  /** Reopens the tabs closed last and shows one, with focus on its tab; see `useWorkspaceTabs`. */
  reopenTabs(): void;
  /** Opens these folders in the Explorer and in the Pages sidebar, so the item they lead to shows. */
  revealFolders(paths: string[]): void;
  /**
   * Shows the items at `paths` in the Explorer, as after an upload, without opening them: the left
   * panel switches to the Explorer, their folders open, the first scrolls into view, and their rows
   * are tinted a moment. The tint fades about 2 seconds after the left panel is on screen, at the
   * next click anywhere, or once another item opens.
   */
  revealInExplorer(paths: string[]): void;
  /**
   * Opens the right panel on `item`'s details, in place of a tab it shows, until the main panel
   * shows another tab.
   */
  showDetails(item: ItemSummary): void;
  /**
   * Only in a side panel's page: opens `destination`, which shows `target`, in a new tab in the
   * main panel, as Ctrl+click or "Open in new tab" asks there. Where the panel opens over the page,
   * it closes, so the page that opened shows.
   */
  openInMain?(target: TabTarget, destination: NavigateOptions): void;
  /** Closes this window's tabs that `match` picks, as their close buttons would. */
  closeTabsWhere(match: (tab: WorkspaceTab) => boolean): void;
  /**
   * The Nest path of the folder open in the Explorer now: the shown tab's folder, or the folder
   * its item is in; null when the shown tab isn't an item in the Nest.
   */
  explorerFolder(): string | null;
  /** This window's open tabs in this Nest, in the tabs row's order. */
  openTabs(): readonly WorkspaceTab[];
};

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

/** The open Nest and its shell; only pages under `/n/<nest>` read it. */
export function useWorkspace(): WorkspaceContextValue {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useWorkspace needs the workspace shell around it.");
  return workspace;
}
