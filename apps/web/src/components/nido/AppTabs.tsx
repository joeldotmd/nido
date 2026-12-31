import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { InfoTooltip } from "./InfoTooltip";
import { ItemIcon } from "./ItemIcon";
import { useAppWindow } from "./app-window";
import { openMenuUnder } from "./ItemContextMenu";
import { ariaShortcut, isCommandShortcut, useShortcutHint } from "./keyboard-shortcuts";
import { TabContextMenu } from "./TabMenus";
import { isMacPlatform } from "./use-show-hidden";
import { useWorkspace, type PanelPosition, type WorkspaceTab } from "./workspace-context";

type AppTabsProps = {
  /** The panel the tabs are in; the main panel's unless set. */
  position?: PanelPosition;
  tabs: WorkspaceTab[];
  /** The shown tab's key; null when the page shown has no tab. */
  activeTab: string | null;
  onTabChange(tab: WorkspaceTab): void;
  /**
   * Closes `closing`. Returns null when none was open, else `next`: the tab shown instead when the
   * shown one closed, `then` if it stays open, else the one used last.
   */
  onTabsClose(
    closing: WorkspaceTab[],
    then?: WorkspaceTab | null,
  ): { next: WorkspaceTab | null } | null;
  /** Whether a closed tab can be reopened. */
  canReopen: boolean;
  /** Reopens the tabs closed last; returns the tab shown, or null when none came back. */
  onTabsReopen(): WorkspaceTab | null;
  /** A tab to focus once it's in the row, such as one reopened from the empty panel. */
  focusRequest?: { key: string } | null;
  panelId: string;
  /** Moves a tab to another panel, from its menus' "Move to…". Without it, they have none. */
  onTabMove?(tab: WorkspaceTab, panel: PanelPosition): void;
};

/**
 * Tab ids are element ids, so they're made from the tab's panel and place, not its key, which is a
 * path. The main panel's have no panel in them.
 */
export const workspaceTabId = (index: number, position: PanelPosition = "main") =>
  position === "main" ? `workspace-tab-${index}` : `workspace-${position}-tab-${index}`;

/** The tab list's name, for screen readers: the main panel's is the one they've always heard. */
const tabListName = (position: PanelPosition) =>
  position === "main" ? "Open tabs" : `Open tabs in the ${position} panel`;

/**
 * Scrolls `list` sideways, as little as it takes, so `tab` shows whole inside it. A tab wider than
 * the list, as in a narrow side panel, shows from its start, so its name reads.
 */
function scrollIntoList(list: HTMLElement, tab: HTMLElement) {
  const listBox = list.getBoundingClientRect();
  const tabBox = tab.getBoundingClientRect();
  // The list’s side padding matches the width of each curve. Include both curves when scrolling the
  // tab into view.
  const curve = Number.parseFloat(getComputedStyle(list).paddingLeft) || 0;
  const left = tabBox.left - curve;
  const right = tabBox.right + curve;
  if (left < listBox.left || right - left > listBox.width) {
    list.scrollLeft -= listBox.left - left;
  } else if (right > listBox.right) list.scrollLeft += right - listBox.right;
}

/**
 * The shape behind the active tab’s name covers the divider so the tab meets the page. On other
 * tabs it stops above the divider and appears only on hover or keyboard focus.
 */
function JoinedShape({ shown }: { shown: boolean }) {
  return (
    <span
      aria-hidden
      data-joined-shape={shown ? "shown" : "hover"}
      className="nido-joined-tab rounded-t-tab-joined pointer-events-none absolute inset-x-[calc(-1*var(--tab-border-width))] -z-10"
    />
  );
}

/**
 * Cancels the Menu key's next keyup, wherever focus is by then (in the menu just opened). Windows'
 * Chromium opens its own menu on that keyup unless the page handled it. If the window loses
 * focus first, we remove the listener so a later press elsewhere still opens the browser's menu.
 */
function cancelMenuKeyUp() {
  const stop = () => {
    document.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", stop);
  };
  const onKeyUp = (event: globalThis.KeyboardEvent) => {
    if (event.code !== "ContextMenu") return;
    event.preventDefault();
    stop();
  };
  document.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", stop);
}

const plainKey = (event: KeyboardEvent) =>
  !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

/**
 * The open tabs row. Each tab closes from its close button, a middle-click, or Delete while it has
 * focus (also ⌫ on a Mac). Its menu, from a right-click, a long press on a touch screen, or the
 * Menu key, Shift+F10 or (on a Mac) Control+Return while it has focus, closes it, the other tabs,
 * the tabs to its right, or all tabs, and reopens the tabs closed last. With
 * `editor.tabCloseButtons` at `current-and-hover`, only the tab shown keeps its close button in
 * view; another tab shows it under the pointer or with keyboard focus. The tab shown's close button
 * names the shortcut that closes it in its tooltip. When the active tab changes, tabs open or
 * close, or the row narrows, the row scrolls to show the whole active tab. If the tab is wider
 * than the row, the row shows the start of its name.
 */
export function AppTabs({
  position = "main",
  tabs,
  activeTab,
  onTabChange,
  onTabsClose,
  canReopen,
  onTabsReopen,
  focusRequest,
  panelId,
  onTabMove,
}: AppTabsProps) {
  const { nest } = useWorkspace();
  const { snapshot } = useSettings();
  const closeButtons = snapshot?.values["editor.tabCloseButtons"] ?? "all";
  const closeShortcut = useShortcutHint("tabs.close");
  const mac = isMacPlatform();
  const appWindow = useAppWindow();
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const listRef = useRef<HTMLDivElement>(null);
  // Set by a menu's close, for its menu to put focus there as it closes, not back where it was.
  const focusAfterMenu = useRef<{ key: string | null } | null>(null);

  useEffect(() => {
    if (focusRequest) tabRefs.current.get(focusRequest.key)?.focus();
  }, [focusRequest]);

  // Before the browser paints, so the tab shown never flashes out of view.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || activeTab === null) return;
    const showActive = () => {
      const tab = tabRefs.current.get(activeTab)?.parentElement;
      if (tab) scrollIntoList(list, tab);
    };
    showActive();
    // Without ResizeObserver the row isn't followed as it narrows.
    if (typeof ResizeObserver === "undefined") return;
    const resized = new ResizeObserver(showActive);
    resized.observe(list);
    return () => resized.disconnect();
  }, [activeTab, tabs.length]);

  const activateTab = (index: number) => {
    const tab = tabs[index];
    if (!tab) return;
    onTabChange(tab);
    tabRefs.current.get(tab.key)?.focus();
  };

  // Focus goes to the tab that becomes current, or stays in the row when the closed tab had it.
  // After the last tab, the empty panel takes it.
  const closeTab = (tab: WorkspaceTab) => {
    const hadFocus = tabRefs.current.get(tab.key)?.parentElement?.contains(document.activeElement);
    const closed = onTabsClose([tab]);
    if (!closed) return;
    const rest = tabs.filter((open) => open.key !== tab.key);
    const focusKey =
      closed.next?.key ??
      (hadFocus ? (rest.find((open) => open.key === activeTab) ?? rest[0])?.key : undefined);
    if (focusKey !== undefined) tabRefs.current.get(focusKey)?.focus();
  };

  // Focus goes to the tab current after a menu's close, else to the menu's tab when it stays.
  // After the last tab, the empty panel takes it.
  const closeFromMenu = (closing: WorkspaceTab[], then: WorkspaceTab | null) => {
    const closed = onTabsClose(closing, then);
    if (!closed) return;
    const gone = new Set(closing.map((tab) => tab.key));
    const kept = [closed.next?.key, activeTab, then?.key].find(
      (key) => key != null && !gone.has(key) && tabs.some((open) => open.key === key),
    );
    focusAfterMenu.current = { key: kept ?? null };
  };
  // Focus goes to the tab reopened to show.
  const reopenFromMenu = () => {
    const shown = onTabsReopen();
    if (shown) focusAfterMenu.current = { key: shown.key };
  };
  // The moved tab takes focus in its new row (the shell's), so the menu leaves it alone.
  const moveFromMenu =
    onTabMove &&
    ((tab: WorkspaceTab, panel: PanelPosition) => {
      focusAfterMenu.current = { key: null };
      onTabMove(tab, panel);
    });
  const focusAfterMenuClose = (event: Event) => {
    const after = focusAfterMenu.current;
    if (!after) return;
    focusAfterMenu.current = null;
    event.preventDefault();
    if (after.key !== null) tabRefs.current.get(after.key)?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    // Prevented, so a browser that opens the menu for the key itself, as off a Mac, opens it once.
    if (isCommandShortcut(event.nativeEvent, "tabs.menu", mac, appWindow)) {
      event.preventDefault();
      if (event.code === "ContextMenu") cancelMenuKeyUp();
      openMenuUnder(event.currentTarget.parentElement ?? event.currentTarget);
      return;
    }
    let nextIndex: number | null = null;

    switch (event.key) {
      case "ArrowRight":
        nextIndex = (index + 1) % tabs.length;
        break;
      case "ArrowLeft":
        nextIndex = (index - 1 + tabs.length) % tabs.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = tabs.length - 1;
        break;
      case "Backspace":
      case "Delete": {
        // A Mac keyboard's ⌫ is Backspace; Delete there needs Fn.
        if (!plainKey(event) || (event.key === "Backspace" && !isMacPlatform())) return;
        const tab = tabs[index];
        if (!tab) return;
        event.preventDefault();
        closeTab(tab);
        return;
      }
      default:
        return;
    }

    event.preventDefault();
    activateTab(nextIndex);
  };

  // A middle-click closes the tab instead of starting the browser's autoscroll.
  const handleMouseDown = (event: MouseEvent) => {
    if (event.button === 1) event.preventDefault();
  };
  const handleAuxClick = (event: MouseEvent, tab: WorkspaceTab) => {
    if (event.button !== 1) return;
    event.preventDefault();
    closeTab(tab);
  };

  return (
    <>
      <div
        ref={listRef}
        // Extend the list by 1 px so the active tab can cover the divider. A scrollbar would
        // separate the tab from the page, so hide it and let the wheel scroll the row sideways.
        className="-mb-(--panel-edge-width) flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-(--tab-list-gap) self-stretch overflow-x-auto overflow-y-hidden px-(--tab-joined-curve) pt-(--tab-joined-gap) pb-(--panel-edge-width)"
        onWheel={(event) => {
          if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY;
        }}
        role="tablist"
        aria-label={tabListName(position)}
      >
        {tabs.map((tab, index) => {
          const selected = tab.key === activeTab;
          const closeOnHover = closeButtons === "current-and-hover" && !selected;
          return (
            <TabContextMenu
              key={tab.key}
              tab={tab}
              shown={selected}
              tabs={tabs}
              onClose={closeFromMenu}
              canReopen={canReopen}
              onReopen={reopenFromMenu}
              onCloseAutoFocus={focusAfterMenuClose}
              onMove={moveFromMenu}
            >
              <div
                onMouseDown={handleMouseDown}
                onAuxClick={(event) => handleAuxClick(event, tab)}
                data-nido-part="tab"
                className={cn(
                  "nido-motion-fast nido-ui-navigation nido-focus-row group/tab rounded-tab relative isolate flex h-(--tab-height) max-w-(--tab-max-width) min-w-(--tab-min-width) items-center border-(length:--tab-border-width) border-transparent text-(length:--control-text-sm) transition-colors",
                  selected ? "text-foreground z-10" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <JoinedShape shown={selected} />
                <button
                  ref={(node) => {
                    if (node) tabRefs.current.set(tab.key, node);
                    else tabRefs.current.delete(tab.key);
                  }}
                  type="button"
                  role="tab"
                  id={workspaceTabId(index, position)}
                  aria-controls={panelId}
                  aria-selected={selected}
                  aria-keyshortcuts={`Delete ${ariaShortcut("tabs.menu", mac, appWindow)}`}
                  tabIndex={selected || (activeTab === null && index === 0) ? 0 : -1}
                  onClick={() => onTabChange(tab)}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                  className={cn(
                    // Extend the button’s click area to the top and bottom of the tab shape.
                    "after:absolute after:inset-x-0 after:-inset-y-(--tab-joined-reach) after:content-['']",
                    "rounded-tab flex h-full min-w-0 flex-1 items-center gap-(--tab-gap) pl-(--tab-padding-x) text-left",
                    closeOnHover && "[@media(hover:none)]:pr-(--tab-padding-x)",
                  )}
                >
                  {tab.icon ? (
                    <UiIcon icon={tab.icon} active={selected} size="file" />
                  ) : (
                    <ItemIcon
                      kind={tab.kind}
                      name={tab.label}
                      layout={tab.layout}
                      path={tab.path}
                      ownIcon={tab.path === "." ? nest.icon : null}
                      active={selected}
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate">{tab.label}</span>
                </button>
                <InfoTooltip label="Close tab" shortcut={selected ? closeShortcut : undefined}>
                  <button
                    type="button"
                    // A tab list may hold only tabs, so the button is for pointers only: keyboard
                    // and screen reader users close a tab with Delete on the tab itself.
                    tabIndex={-1}
                    aria-hidden
                    // Keep focus where it was; closing moves it when it needs to.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => closeTab(tab)}
                    className={cn(
                      "hover:bg-accent hover:text-foreground rounded-icon-button-sm relative mx-(--tab-close-margin-x) flex size-(--tab-close-size) shrink-0 items-center justify-center pointer-coarse:after:absolute pointer-coarse:after:size-(--touch-target-size) pointer-coarse:after:content-['']",
                      // Hidden, not see-through, so it can't be clicked while out of view. Its
                      // place stays, so the row doesn't shift under the pointer. A screen with no
                      // hover could never show it, so there it gives its place to the label, and
                      // the tab's menu (a long press) closes the tab.
                      closeOnHover &&
                        "invisible group-hover/tab:visible group-has-focus-visible/tab:visible [@media(hover:none)]:hidden",
                    )}
                  >
                    <UiIcon icon="ui.action.close" size={14} />
                  </button>
                </InfoTooltip>
              </div>
            </TabContextMenu>
          );
        })}
      </div>
    </>
  );
}
