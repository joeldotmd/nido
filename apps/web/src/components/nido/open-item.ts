import type { ItemSummary } from "@nido/core/content-contract";
import { useRouter, type NavigateOptions } from "@tanstack/react-router";
import { useCallback, type MouseEvent } from "react";
import { itemLink } from "@/routes/item-address";
import { showsNoTabs } from "@/routes/no-tabs-address";
import { useSettings } from "@/settings/settings-context";
import { useCloseSidebarOverlay } from "./sidebar-overlay";
import type { NidoRouter } from "@/routes/router";
import { useStartItemReads } from "./start-item-reads";
import { useTrashedPlace } from "./trash/trashed-place";
import {
  useWorkspace,
  type PanelPosition,
  type TabTarget,
  type WorkspaceContextValue,
} from "./workspace-context";

/** The parts of a click that decide where it opens. */
export type OpenGesture = Pick<MouseEvent, "ctrlKey" | "metaKey" | "button">;

/**
 * Where to open: `gesture` is the click, `newTab` asks for a new tab outright.
 */
export type OpenOptions = { gesture?: OpenGesture; newTab?: boolean };

/**
 * Whether an open goes to a new tab: Ctrl or ⌘ held, or the middle button. With
 * `editor.openInNewTab` on (`alwaysNewTab`), every open does.
 */
export function opensNewTab(
  { gesture, newTab = false }: OpenOptions,
  alwaysNewTab: boolean,
): boolean {
  if (newTab || alwaysNewTab) return true;
  return gesture !== undefined && (gesture.ctrlKey || gesture.metaKey || gesture.button === 1);
}

/** The `#…` a destination goes to in its page, if any. */
function destinationHash(destination: NavigateOptions): string {
  if (typeof destination.hash === "string") return destination.hash;
  return typeof destination.href === "string" ? (destination.href.split("#")[1] ?? "") : "";
}

/** `opensNewTab` with this client's `editor.openInNewTab`. */
export function useOpensNewTab(): (options: OpenOptions) => boolean {
  const { snapshot } = useSettings();
  const alwaysNewTab = snapshot?.values["editor.openInNewTab"] ?? false;
  return useCallback((options) => opensNewTab(options, alwaysNewTab), [alwaysNewTab]);
}

/**
 * Opens `destination`, which shows `target`, through `router` in `workspace`'s panel: in a new tab
 * when `newTab` says so, else in the current one. When a tab already shows it, that tab comes up
 * at the address it was at, mode included, as a browser switches to an open tab; a tab a side
 * panel holds shows there. An open from the empty panel takes the panel's step in history, so Back
 * doesn't return to it.
 */
export function openInPanel(
  router: NidoRouter,
  workspace: Pick<WorkspaceContextValue, "beginOpen" | "tabAddress" | "showHeldTab">,
  target: TabTarget,
  destination: NavigateOptions,
  newTab: boolean,
): boolean {
  if (workspace.showHeldTab?.(target)) return false;
  const existing = workspace.tabAddress(target);
  if (existing !== null) {
    // That tab's page places nothing new, so no open waits for it.
    // The tab's own address, with the place in it the link asks for, if any.
    const hash = destinationHash(destination);
    void router.navigate({ href: hash ? `${existing.split("#")[0]}#${hash}` : existing });
    return false;
  }
  workspace.beginOpen(target, newTab);
  void router.navigate(showsNoTabs(router) ? { ...destination, replace: true } : destination);
  return true;
}

/**
 * Opens a page of the workspace with `openInPanel`: in the current tab, or in a new tab when
 * `opensNewTab` says so. In a side panel's page, a new tab opens in the main panel
 * (`openInMain`), as Ctrl+click, a middle-click or "Open in new tab" asks; other opens stay in the
 * panel's tab. An open from the sidebar's overlay closes it.
 */
export function useOpenInWorkspace() {
  const router = useRouter();
  const { beginOpen, tabAddress, showHeldTab, openInMain } = useWorkspace();
  const newTabFor = useOpensNewTab();
  const closeOverlay = useCloseSidebarOverlay();
  const startReads = useStartItemReads();
  return useCallback(
    (
      target: TabTarget,
      destination: NavigateOptions,
      options: OpenOptions = {},
      item?: ItemSummary,
    ) => {
      // `editor.openInNewTab` doesn't count here: a side panel's links keep working in its tab.
      if (openInMain && opensNewTab(options, false)) {
        openInMain(target, destination);
        return;
      }
      closeOverlay();
      const began = openInPanel(
        router,
        { beginOpen, tabAddress, showHeldTab },
        target,
        destination,
        newTabFor(options),
      );
      if (began && item) startReads(item);
    },
    [beginOpen, closeOverlay, newTabFor, openInMain, router, showHeldTab, startReads, tabAddress],
  );
}

/** Opens an item at its address; see `useOpenInWorkspace`. */
export function useOpenItem() {
  const open = useOpenInWorkspace();
  const { nestParam } = useWorkspace();
  return useCallback(
    (item: ItemSummary, options: OpenOptions = {}) =>
      open({ id: item.id, path: item.path }, itemLink(nestParam, item), options, item),
    [open, nestParam],
  );
}

/**
 * Open `target` at `destination` in the chosen panel. Return `undefined` on phones and in the trash
 * so the menu omits “Open in…”. Pass `item` when available so the tab can show its name and icon
 * immediately.
 */
export function useOpenInPanel(
  target: TabTarget,
  destination: NavigateOptions,
  item?: ItemSummary,
): ((panel: PanelPosition) => void) | undefined {
  const router = useRouter();
  const { openInPanel } = useWorkspace();
  const trashed = useTrashedPlace();
  if (!openInPanel || trashed) return undefined;
  return (panel) => openInPanel(target, router.buildLocation(destination).href, panel, false, item);
}

/** Gives an item's public address, with the app's base, as Copy link copies it. */
export function useItemPublicLink() {
  const router = useRouter();
  const { nestParam } = useWorkspace();
  return useCallback(
    (item: Pick<ItemSummary, "kind" | "name" | "path" | "id">) =>
      router.buildLocation(itemLink(nestParam, item)).publicHref,
    [router, nestParam],
  );
}

/**
 * Event handlers for a button that opens something with `open`: a click, and a middle-click,
 * which doesn't start the browser's autoscroll.
 */
export function openButtonHandlers(open: (gesture: OpenGesture) => void) {
  return {
    onClick: (event: MouseEvent) => open(event),
    onAuxClick: (event: MouseEvent) => {
      if (event.button !== 1) return;
      event.preventDefault();
      open(event);
    },
    onMouseDown: (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault();
    },
  };
}

/**
 * Event `handlers` for a link that opens `destination` in the workspace with `useOpenInWorkspace`:
 * a click (in the current tab, or a new one when `opensNewTab` says so) and a middle-click (a new
 * tab, not the browser's), and `openInNewTab` for a menu. Shift+click and Alt+click are left to
 * the browser.
 */
export function useNewTabLink(target: TabTarget, destination: NavigateOptions, item?: ItemSummary) {
  const open = useOpenInWorkspace();
  const openInNewTab = () => open(target, destination, { newTab: true }, item);
  const { onAuxClick, onMouseDown } = openButtonHandlers(openInNewTab);
  return {
    openInNewTab,
    handlers: {
      onClick: (event: MouseEvent) => {
        if (event.shiftKey || event.altKey) return;
        event.preventDefault();
        open(target, destination, { gesture: event }, item);
      },
      onAuxClick,
      onMouseDown,
    },
  };
}
