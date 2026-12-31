import type { ItemDetails, ItemSummary, NestSummary } from "@nido/core/content-contract";
import { defaultPanelLayout, movePanelView } from "@nido/core/setting-choices";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useMatch, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { contentKeys, itemByPathQuery } from "@/api/content-queries";
import { forgetClosedTabChats } from "@/components/chats/kept-chats";
import { NewChatShortcut } from "@/components/chats/use-new-chat";
import { OutboxSender } from "@/components/chats/use-outbox";
import { useDataSource } from "@/api/data-source";
import { PANEL_MIN_WIDTH, SidePanel, sidePanelWidth, type SidePanelPosition } from "@nido/ui";
import { useAgentInstallEvents } from "@/api/agent-installs";
import { useNestChanges, useSettingsChanges } from "@/api/nest-changes";
import { cn } from "@/lib/utils";
import { isItemSummary } from "@/api/api-guards";
import { baseName } from "@/lib/nest-path";
import { ancestorPaths, contentKind, itemTitle } from "./item-labels";
import { cachedSummary } from "./known-item";
import { opensNewTab } from "./open-item";
import { NO_TABS_ROUTE, noTabsLink, showsNoTabs } from "@/routes/no-tabs-address";
import { useSettings } from "@/settings/settings-context";
import type { NidoRouter } from "@/routes/router";
import { workspaceTabId } from "./AppTabs";
import { DetailsView, DetailsViewHeader, NoDetails, useTabItem } from "./DetailsView";
import { useCommandShortcuts } from "./keyboard-shortcuts";
import { MaximizeButton } from "./MaximizeButton";
import { RenameProvider } from "./move/RenameProvider";
import { useSeveralActions } from "./several/several-actions";
import { SeveralActionsProvider } from "./several/SeveralActionsProvider";
import { DeleteProvider } from "./trash/DeleteProvider";
import { MoveToTrashProvider, useTrashActions } from "./trash/MoveToTrashProvider";
import { ItemDragProvider } from "./drag/ItemDragProvider";
import type { SidebarList } from "./drag/item-drags";
import { useMoveDropped } from "./drag/use-move-dropped";
import { UploadProvider } from "./upload/UploadProvider";
import { UnfinishedMoveToasts } from "./move/UnfinishedMoveToasts";
import { EmptyPanel } from "./EmptyPanel";
import { DETAILS_VIEW, panelOfView, type PanelViewId } from "./panel-views";
import { PanelViewsBar } from "./PanelViewsBar";
import { PanelTabs } from "./PanelTabs";
import { heldTabIcons, SidePanelRouter, useShownHeldTab } from "./held-tabs";
import { openInPanel as openThroughRouter } from "./open-item";
import { PanelPage, switchPanelHistories, withoutBase } from "./PanelPage";
import { PanelMaximizeContext } from "./panel-maximize";
import { PanelToggle } from "./PanelToggle";
import { TabHoldTip } from "./TabHoldTip";
import { usePageSaveAlerts } from "./page/page-save-alerts";
import { pageSaveQueues } from "./page/use-page-saving";
import { SIDEBAR_BESIDE_PAGE, SidebarOverlayContext } from "./sidebar-overlay";
import { forgetClosedTabs } from "./tab-places";
import { hiddenRowClasses, MaximizedLayoutContext, useMaximize } from "./use-maximize";
import { useMediaQuery } from "./use-media-query";
import { useOpenFolders } from "./use-open-folders";
import { usePanelLayout } from "./use-panel-layout";
import { pressUndoKey } from "./undo/undo-keys";
import type { UndoLabel } from "./undo/undo-sentences";
import { useSidePanels } from "./use-side-panels";
import { useShowHiddenShortcut } from "./use-show-hidden";
import { useSideSwipe } from "./use-side-swipe";
import { useTabSwitch } from "./use-tab-switch";
import { showsTarget, tabAfterClose, useWorkspaceTabs } from "./use-workspace-tabs";
import {
  tabNameInSentence,
  tabPanel,
  type PanelPosition,
  type TabTarget,
  WorkspaceContext,
  type WorkspaceContextValue,
  type WorkspaceTab,
} from "./workspace-context";
import type { ActivityContext } from "./workspace-types";
import { newItemFolder } from "./new-item/new-item-folder";
import { NewItemProvider } from "./new-item/new-item-rows";
import { ListViews, ListViewsHeader, useListFilters, type SelectedItems } from "./ListViews";

/**
 * A Nest's workspace: the sidebar, the open tabs with Back and Forward, and the page the address
 * names in the tab panel. Tabs and open folders are this Nest's: tabs remembered by this window,
 * open folders by this browser. What's shown follows the Nest's changes on disk and the settings
 * its answers follow. Maximize hides the sidebar, and the rows `maximize.hide` names, until
 * Restore; it stays on across tabs. Closing the current tab shows the tab `editor.tabAfterClose`
 * picks. Closing the last tab shows the empty panel and restores the
 * layout. The empty panel's address shows the tab used last instead while any tab is open. Closed
 * tabs reopen from the tab menus and the empty panel. Alt+W (Option+W on a Mac) closes the tab
 * shown and Alt+Shift+T reopens, from anywhere but a dialog. Alt+. and Alt+, switch to the next
 * and previous tab, in the order `editor.tabSwitchOrder` picks. Past `editor.tabLimit`, a new tab
 * or a reopen closes the tabs used longest ago, and screen readers hear which. Back and Forward
 * show each step in the tab it showed in; a closed tab's step brings that tab back. Its items can be
 * renamed from their menus where the API can change files. Narrower than 1,024 px, the sidebar
 * starts closed and opens over the page, as a dialog; opening anything from it closes it. There,
 * a swipe from left to right across the page opens it too, and one from right to left across it
 * or the dimmed page closes it. Item details open in the right panel, beside the page at its
 * remembered width, or over it from the right edge where the sidebar opens over it; Maximize hides
 * it like the sidebar. Details starts on the right and opens wherever you move it. From 640px up,
 * “Move to…” moves a view between side panels or a tab from the main panel to
 * either side panel and back. “Switch panels” swaps the two side panels.
 * In a side panel, a tab has its own tab row, Back and Forward, and an icon under
 * the bar's views; picking a view shows the view, with the tab waiting behind its icon, and the
 * panel goes back to its view once the tab closes or moves out. Both side panels hold tabs the same
 * way. A new tab opened from a held tab's page opens in the main panel, and a panel over the page
 * closes for it. At 640 px and wider, closing a side panel leaves its activity bar visible. Choose
 * a view or tab to reopen the panel. A panel that opens over the page covers its own bar.
 */
export function WorkspaceShell({
  nest,
  nestParam,
  children,
}: {
  nest: NestSummary;
  /** The Nest's address segment, `<name>-<id>`. */
  nestParam: string;
  children: ReactNode;
}) {
  const tabPanelId = "workspace-tabpanel";
  const tabPanelRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { href } = useLocation();
  const sidebarBeside = useMediaQuery(SIDEBAR_BESIDE_PAGE);
  const {
    left: leftPanel,
    right: rightPanel,
    picked,
    pick,
    unpick,
    switchSides,
  } = useSidePanels(sidebarBeside);
  const { setOpen: setRightOpen, close: closeRight } = rightPanel;
  const { setOpen: setLeftOpen, close: closeLeft } = leftPanel;
  // The lists' filters outlive them, while a tab the left panel holds shows in their place.
  const [listFilters, setListFilter] = useListFilters();
  const openSidebarRef = useRef<HTMLButtonElement>(null);
  const { snapshot } = useSettings();
  const {
    tabs,
    moveTab,
    holdTab,
    updateTab,
    canReopen,
    showTab: showStoredTab,
    showActive,
    showNoTab,
    beginOpen,
    beginSwitch,
    endSwitch,
    closeTabs: closeStoredTabs,
    reopenTabs: reopenStoredTabs,
    tabAddress,
    tabFor,
  } = useWorkspaceTabs(nest.id, snapshot?.values["editor.tabLimit"] ?? 0);
  const afterClose = snapshot?.values["editor.tabAfterClose"] ?? "most-recent";
  // Read when asked, so a change to the tabs doesn't draw everything under the context again.
  const tabsNow = useRef(tabs);
  tabsNow.current = tabs;
  const [tabStatus, setTabStatus] = useState("");
  // A tab reopened from the empty panel, for the tabs row to focus once it's there.
  const [focusRequest, setFocusRequest] = useState<{ key: string } | null>(null);
  const {
    openPaths,
    setFolderOpen,
    revealFolders: revealExplorerFolders,
  } = useOpenFolders(nest.id);
  // The Pages sidebar's own open folders, apart from the Explorer's.
  const pageFolders = useOpenFolders(nest.id, "pages");
  const revealPageFolders = pageFolders.revealFolders;
  const revealFolders = useCallback(
    (paths: string[]) => {
      revealExplorerFolders(paths);
      revealPageFolders(paths);
    },
    [revealExplorerFolders, revealPageFolders],
  );
  // Items tinted in the Explorer, just uploaded, while the item open then stays open.
  // Leave `while` unset for drops because moving the open item changes its path. Set `seen` when
  // the first highlighted row appears.
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const markSelectionSeen = useCallback(
    () => setSelection((current) => (current.seen ? current : { ...current, seen: true })),
    [],
  );
  // Remember each panel’s last selection when it reopens. Fall back to its first view.
  const [panelLayout, setPanelLayout] = usePanelLayout();
  const [chosenViews, setChosenViews] = useState<PanelViewId[]>(() => [
    contextAt(router.state.location),
  ]);
  const chooseView = useCallback(
    (view: PanelViewId) =>
      setChosenViews((chosen) => [view, ...chosen.filter((other) => other !== view)]),
    [],
  );
  const viewIn = (position: SidePanelPosition) =>
    chosenViews.find((view) => panelLayout[position].includes(view)) ??
    panelLayout[position][0] ??
    null;
  const explorerPanel = panelOfView(panelLayout, "explorer");
  const detailsPanel = panelOfView(panelLayout, "details");
  useShowHiddenShortcut();
  // A Page's failed saves, tried again and told, also after its view is gone.
  usePageSaveAlerts(pageSaveQueues);
  const { maximized, toggleMaximize, restore, layout, announcement } = useMaximize(sidebarBeside);
  // Maximize closes the overlay instead of hiding it, so Restore doesn't bring it back unasked.
  if (!sidebarBeside && maximized !== null && leftPanel.open) leftPanel.close();
  const phone = useMediaQuery(PHONE);
  const touch = useMediaQuery("(pointer: coarse)");
  // The held tab each side panel shows, in place of its view; null shows the view.
  const [leftTabId, setLeftTabId] = useShownHeldTab(nest.id, "left");
  const [rightTabId, setRightTabId] = useShownHeldTab(nest.id, "right");
  // Shows the held tab `id` in the side panel at `position`, and opens the panel.
  const showHeldIn = useCallback(
    (position: SidePanelPosition, id: string) => {
      if (position === "left") {
        setLeftTabId(id);
        setLeftOpen(true);
      } else {
        setRightTabId(id);
        setRightOpen(true);
      }
    },
    [setLeftOpen, setLeftTabId, setRightOpen, setRightTabId],
  );
  const tabsRowHidden = layout !== null && layout.hides !== "other-panels";
  // A maximized side panel's top row slides away as the main panel's tabs row does.
  const sideTopRow = (position: SidePanelPosition, className?: string) =>
    maximized === position && tabsRowHidden
      ? {
          "data-maximize-row": true,
          className: cn(hiddenRowClasses("tabs", layout.revealed), className),
        }
      : className === undefined
        ? undefined
        : { className };
  // A side panel's view ends its header with Maximize, beside the main panel only: over the page,
  // on narrow screens, the panel already fills the screen or most of it.
  const sideMaximize = (position: SidePanelPosition) =>
    sidebarBeside ? (
      <MaximizeButton
        maximized={maximized === position}
        onToggle={() => toggleMaximize(position)}
      />
    ) : null;
  const closeSwipe = useSideSwipe("left", leftPanel.close);
  // As with the sidebar, Maximize closes the right panel where it opens over the page.
  if (!sidebarBeside && maximized !== null && rightPanel.open) rightPanel.close();
  const closeRightSwipe = useSideSwipe("right", rightPanel.close);
  const setLeftWidth = leftPanel.setWidth;
  const setRightWidth = rightPanel.setWidth;
  // As a side panel's edge starts to move: the most it may take is what it's drawn at plus the
  // main panel's room to spare. Where the main panel has none, the other side panel is narrowed
  // for it too; it keeps the width it's drawn at, so only the moved edge moves.
  const sidePanelRoom = useCallback(
    (position: SidePanelPosition) => (drawn: number) => {
      const main = tabPanelRef.current?.parentElement;
      if (!main?.parentElement) return drawn;
      const spare =
        main.getBoundingClientRect().width - (parseFloat(getComputedStyle(main).minWidth) || 0);
      if (spare < 1) {
        const other = position === "left" ? "right" : "left";
        // Only an open panel can shrink. Measuring a closed panel would save the bar’s width as the
        // panel width.
        const open = main.parentElement.querySelector(`:scope > [data-panel="${other}"]`);
        const otherDrawn = open?.getBoundingClientRect().width ?? 0;
        if (otherDrawn >= 1) {
          (other === "left" ? setLeftWidth : setRightWidth)(sidePanelWidth(other, otherDrawn));
        }
      }
      return drawn + Math.max(0, spare);
    },
    [setLeftWidth, setRightWidth],
  );
  useNestChanges(nest.id);
  useSettingsChanges(nest.id);
  useAgentInstallEvents();
  const { moves } = useDataSource();

  // An item has one tab, in one panel, so it's never drawn twice: reaching it from another panel
  // shows its tab where it is. A main panel tab shows in the main panel, which a side panel over
  // the page uncovers.
  const showTabWhereItIs = useCallback(
    (tab: WorkspaceTab) => {
      const position = tabPanel(tab);
      if (position !== "main") {
        showHeldIn(position, tab.id);
        return;
      }
      if (!sidebarBeside) {
        closeLeft();
        closeRight();
      }
      void router.navigate({ href: tab.href });
    },
    [closeLeft, closeRight, router, showHeldIn, sidebarBeside],
  );
  // If Back reaches an item open in either side panel, show it there. Replace that history
  // entry with the last active main tab or the empty main panel.
  const showMainInstead = useCallback(
    (held: WorkspaceTab) => {
      showTabWhereItIs(held);
      const own = tabAfterClose(tabsNow.current.filter((tab) => tabPanel(tab) === "main"));
      if (own) {
        void router.navigate({ href: own.href, replace: true });
        return;
      }
      if (maximized !== null) toggleMaximize();
      void router.navigate({ ...noTabsLink(nestParam), replace: true });
    },
    [maximized, nestParam, router, showTabWhereItIs, toggleMaximize],
  );

  // Each step in history notes the tab its page showed in, so Back and Forward show it there
  // again. The note is written once the page shows, since an open, a link or a new mode doesn't
  // know the tab its page lands in.
  const showTab = useCallback<WorkspaceContextValue["showTab"]>(
    (tab) => {
      const held = tabFor(tab.key);
      if (held && tabPanel(held) !== "main") {
        showMainInstead(held);
        return;
      }
      const { href, state } = router.state.location;
      const noted = state.tab?.nest === nest.id ? state.tab.id : null;
      const shown = showStoredTab({ ...tab, href }, noted);
      const statuses = [
        ...(shown.reopened ? [`Reopened ${tabNameInSentence(shown.reopened)}`] : []),
        ...(shown.closed.length > 0 ? [closedStatus(shown.closed)] : []),
      ];
      if (statuses.length > 0) setTabStatus(statuses.join(". "));
      // A newer step may already be on its way, such as the next tab while Ctrl+Tab is held. A
      // `replace` with this step's address would undo it; that step gets its note when it shows.
      if (noted === shown.id || router.latestLocation.state.__TSR_key !== state.__TSR_key) return;
      void router.navigate({
        href,
        state: (previous) => ({ ...previous, tab: { nest: nest.id, id: shown.id } }),
        replace: true,
        resetScroll: false,
        // The page has shown, and a Page keeps its own scroll when its tab shows again.
        hashScrollIntoView: false,
      });
    },
    [nest.id, router, showMainInstead, showStoredTab, tabFor],
  );
  // The reopened tab's page shows in place of the empty panel, which doesn't stay in history. It
  // reads its item afresh, so an item gone since it closed shows that, and its tab closes again.
  const reopenTabs = useCallback(() => {
    const reopened = reopenStoredTabs();
    if (!reopened) return null;
    const { show } = reopened;
    const unused = { exact: true, type: "inactive" } as const;
    queryClient.removeQueries({ queryKey: contentKeys.itemById(show.key), ...unused });
    if (show.path !== null) {
      queryClient.removeQueries({
        queryKey: contentKeys.itemByPath(nest.id, show.path),
        ...unused,
      });
    }
    // A held tab comes back in its side panel, and the main panel stays as it is.
    const reopenedIn = tabPanel(show);
    if (reopenedIn !== "main") showHeldIn(reopenedIn, show.id);
    const [only] = reopened.tabs;
    const status =
      reopened.tabs.length === 1 && only
        ? `Reopened ${tabNameInSentence(only)}`
        : `Reopened ${reopened.tabs.length} tabs`;
    setTabStatus(
      reopened.closed.length > 0 ? `${status}. ${closedStatus(reopened.closed)}` : status,
    );
    if (tabPanel(show) === "main") {
      void router.navigate({ href: show.href, replace: showsNoTabs(router) });
    }
    return show;
  }, [nest.id, queryClient, reopenStoredTabs, router, showHeldIn]);
  const reopenFromPanel = useCallback(() => {
    const shown = reopenTabs();
    if (shown) setFocusRequest({ key: shown.key });
  }, [reopenTabs]);
  // The open item's path, as `revealInExplorer` finds it when it's called.
  const activePathRef = useRef<string | null>(null);
  const revealInExplorer = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      chooseView("explorer");
      (explorerPanel === "left" ? setLeftTabId : setRightTabId)(null);
      revealExplorerFolders([...new Set(paths.flatMap(ancestorPaths))]);
      setSelection({
        list: "explorer",
        paths: new Set(paths),
        tintOpenItem: false,
        while: activePathRef.current,
        seen: false,
      });
    },
    [chooseView, explorerPanel, revealExplorerFolders, setLeftTabId, setRightTabId],
  );
  // Highlight the moved items or copies in the sidebar. In Explorer and Pages, expand their parent
  // folders first.
  const showDropped = useCallback(
    (list: SidebarList, paths: readonly string[]) => {
      const folders = [...new Set(paths.flatMap(ancestorPaths))];
      // Projects is a flat list, so it has no folders to expand.
      if (list === "pages") revealPageFolders(folders);
      else if (list === "explorer") revealExplorerFolders(folders);
      setSelection({ list, paths: new Set(paths), tintOpenItem: true, seen: false });
    },
    [revealExplorerFolders, revealPageFolders],
  );
  // Set once `closeTabs` exists, below: a close from the context uses the tabs open then.
  const closeMatchingRef = useRef<WorkspaceContextValue["closeTabsWhere"]>(() => undefined);
  // Keep the router for the visible tab in each side panel so a link to a heading can
  // navigate within that tab when the Page is already open.
  const sideRouters = useRef<Record<SidePanelPosition, NidoRouter | null>>({
    left: null,
    right: null,
  });
  const setLeftRouter = useCallback((router: NidoRouter | null) => {
    sideRouters.current.left = router;
  }, []);
  const setRightRouter = useCallback((router: NidoRouter | null) => {
    sideRouters.current.right = router;
  }, []);
  type OpenInPanel = NonNullable<WorkspaceContextValue["openInPanel"]>;
  // Leave `found` undefined until the first lookup. Pass `null` if it fails so the next call skips
  // the lookup.
  const openInPanelRef = useRef<
    (...args: [...Parameters<OpenInPanel>, found?: ItemSummary | null]) => void
  >(() => undefined);
  const openInPanel = useCallback<OpenInPanel>((...args) => openInPanelRef.current(...args), []);
  const closeTabsWhere = useCallback<WorkspaceContextValue["closeTabsWhere"]>(
    (match) => closeMatchingRef.current(match),
    [],
  );
  // Set below, once the shown tab is known; read when a new chat opens.
  const explorerFolderRef = useRef<string | null>(null);
  const explorerFolder = useCallback(() => explorerFolderRef.current, []);
  // “View details” overrides the item that Details normally
  // shows, until the main panel shows another tab; Details then follows the main panel's tab.
  const shownKeyRef = useRef<string | null>(null);
  const showDetails = useCallback(
    (item: ItemSummary) => {
      pick(item, shownKeyRef.current);
      chooseView("details");
      (detailsPanel === "left" ? setLeftTabId : setRightTabId)(null);
      (detailsPanel === "left" ? setLeftOpen : setRightOpen)(true);
    },
    [chooseView, detailsPanel, pick, setLeftOpen, setLeftTabId, setRightOpen, setRightTabId],
  );
  const openTabs = useCallback(() => tabsNow.current, []);
  // An item held in a side panel shows there when it's opened.
  const showHeldTab = useCallback(
    (target: TabTarget) => {
      const held = tabsNow.current.find(
        (tab) => tabPanel(tab) !== "main" && showsTarget(tab, target),
      );
      if (!held) return false;
      showTabWhereItIs(held);
      return true;
    },
    [showTabWhereItIs],
  );
  // For a held tab's page: shows the tab `match` picks, if it's another one, where it is.
  const showOtherTab = useCallback(
    (own: string, match: (tab: WorkspaceTab) => boolean) => {
      const other = tabsNow.current.find((tab) => tab.id !== own && match(tab));
      if (!other) return false;
      showTabWhereItIs(other);
      return true;
    },
    [showTabWhereItIs],
  );
  // For a held tab's page: a new tab opens in the main panel, and a side panel over the page closes,
  // so the page that opened shows.
  const openInMain = useMemo(() => {
    const from =
      (close: () => void): NonNullable<WorkspaceContextValue["openInMain"]> =>
      (target, destination) => {
        if (!sidebarBeside) close();
        openThroughRouter(
          router,
          { beginOpen, tabAddress, showHeldTab },
          target,
          destination,
          true,
        );
      };
    return { left: from(closeLeft), right: from(closeRight) };
  }, [beginOpen, closeLeft, closeRight, router, showHeldTab, sidebarBeside, tabAddress]);
  const workspace = useMemo<WorkspaceContextValue>(
    () => ({
      nest,
      nestParam,
      showTab,
      showNoTab,
      beginOpen,
      tabAddress,
      showHeldTab,
      openInPanel: phone ? undefined : openInPanel,
      tabFor,
      canReopenTabs: canReopen,
      reopenTabs: reopenFromPanel,
      revealFolders,
      revealInExplorer,
      showDetails,
      closeTabsWhere,
      explorerFolder,
      openTabs,
    }),
    [
      nest,
      nestParam,
      showTab,
      showNoTab,
      beginOpen,
      tabAddress,
      showHeldTab,
      phone,
      openInPanel,
      tabFor,
      canReopen,
      reopenFromPanel,
      revealFolders,
      revealInExplorer,
      showDetails,
      closeTabsWhere,
      explorerFolder,
      openTabs,
    ],
  );
  // The main panel's tabs: the ones its row lists, one of which the address shows.
  const mainTabs = useMemo(() => tabs.filter((tab) => tabPanel(tab) === "main"), [tabs]);
  const activeIndex = mainTabs.findIndex((tab) => tab.href === href);
  const activeTab = mainTabs[activeIndex];
  const activePath = activeTab?.path ?? null;
  activePathRef.current = activePath;
  const selected =
    selection.while === undefined || selection.while === activePath ? selection : NO_SELECTION;
  // Start the 2s timer when the first highlighted row appears in a visible panel. A click clears
  // the highlight sooner.
  const selectedPanel = panelOfView(panelLayout, selected.list);
  const selectedPanelShown =
    (selectedPanel === "left" ? leftPanel : rightPanel).open &&
    (maximized === null || maximized === selectedPanel);
  const tinted = selected.paths.size > 0;
  const seen = tinted && selection.seen && selectedPanelShown;
  useEffect(() => {
    // Not yet seen, a click doesn't count: on a phone, it's the one that opens the panel.
    if (!seen) return;
    const fade = () => setSelection(NO_SELECTION);
    const timer = window.setTimeout(fade, UPLOADED_TINT_MS);
    window.addEventListener("pointerdown", fade, { capture: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", fade, { capture: true });
    };
  }, [seen]);
  // Stop waiting if the list never shows the item. For example, Pages can hide a file dropped into
  // a folder.
  const waiting = tinted && selection.while === undefined && !selection.seen;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setSelection(NO_SELECTION), DROPPED_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  const activeKey = activeTab?.key;
  shownKeyRef.current = activeKey ?? null;
  // With tabs open but none at this address yet, as a link opens, the item shown stays.
  const tabItem = useTabItem(nest.id, mainTabs.length === 0 ? null : activeTab);
  // After the item goes to the trash, the tab can still use its cached path and reading.
  const lastRead = queryClient.getQueryData<ItemDetails>(contentKeys.itemById(activeKey ?? ""));
  const newFolder = newItemFolder(activeTab, tabItem ?? lastRead?.summary ?? null);
  explorerFolderRef.current = activePath === null ? null : newFolder.path;
  // A pick lasts until another tab shows; coming back to its tab then shows that tab's own item.
  if (picked && activeKey !== undefined && picked.tab !== activeKey) unpick();
  const details = picked && picked.tab === (activeKey ?? null) ? picked.item : tabItem;
  // The tabs each side panel holds.
  const leftHeld = useMemo(() => tabs.filter((tab) => tabPanel(tab) === "left"), [tabs]);
  const rightHeld = useMemo(() => tabs.filter((tab) => tabPanel(tab) === "right"), [tabs]);
  // Show the selected tab first. If no view has content, fall back to the first held tab.
  // A panel with no tabs or views shows instructions. If the right panel has only Details
  // and no tabs, it stays closed with its toggle disabled until Details has an item to show.
  const sideState = (position: SidePanelPosition) => {
    const held = position === "left" ? leftHeld : rightHeld;
    const tabId = position === "left" ? leftTabId : rightTabId;
    const views = panelLayout[position];
    const view = viewIn(position);
    const onlyNoDetails = views.length === 1 && view === "details" && details === null;
    const shownTab =
      held.find((tab) => tab.id === tabId) ??
      (view === null || onlyNoDetails ? (held[0] ?? null) : null);
    // Even when Details is empty, the left panel must open so users can reach Settings.
    const nothing = position === "right" && onlyNoDetails && shownTab === null;
    const { open } = position === "left" ? leftPanel : rightPanel;
    return { held, view, shownTab, onlyNoDetails, nothing, shown: open && !nothing };
  };
  const sides = { left: sideState("left"), right: sideState("right") };
  // Picking Details from a held tab shows that tab's item, as "View details" on it would.
  const heldItem = useTabItem(nest.id, sides[detailsPanel].shownTab);
  // Restore the other panels when the maximized panel can no longer open.
  if (maximized !== null && maximized !== "main" && !sides[maximized].shown) restore();
  // While maximized, use Restore to reopen the sidebar.
  const openSwipe = useSideSwipe(
    "right",
    sidebarBeside || leftPanel.open || sides.left.nothing || maximized !== null
      ? null
      : () => leftPanel.setOpen(true),
  );
  // The main panel's address is a held tab's, as after Back: its page doesn't draw here too.
  const heldHere = tabs.find((tab) => tabPanel(tab) !== "main" && tab.href === href) ?? null;
  const heldHereId = heldHere?.id;
  const heldHereRef = useRef(heldHere);
  heldHereRef.current = heldHere;
  useEffect(() => {
    if (heldHereId !== undefined && heldHereRef.current) showMainInstead(heldHereRef.current);
  }, [heldHereId, showMainInstead]);
  // After a move, focus goes to the moved tab in its new row, once it can take it: over the page,
  // the main panel can't until the side panel has closed. The tab's menu leaves focus alone.
  // Focus follows a moved view to its icon in the new bar.
  const [movedFocus, setMovedFocus] = useState<
    { key: string } | { view: PanelViewId; panelClosed?: boolean } | null
  >(null);
  const movedFromBar = useRef(false);
  const movedTabElement = useRef<() => HTMLElement | null>(() => null);
  movedTabElement.current = () => {
    if (!movedFocus) return null;
    if ("view" in movedFocus) {
      // When the panel overlays the page, focus the icon in the dialog. The same icon also appears
      // on the bar underneath.
      const panel = sidebarBeside || movedFocus.panelClosed ? "" : '[role="dialog"] ';
      return document.querySelector<HTMLElement>(`${panel}[data-context="${movedFocus.view}"]`);
    }
    const moved = tabsNow.current.find((tab) => tab.key === movedFocus.key);
    if (!moved) return null;
    const position = tabPanel(moved);
    const row = position === "main" ? mainTabs : sides[position].held;
    const index = row.findIndex((tab) => tab.key === moved.key);
    return index === -1 ? null : document.getElementById(workspaceTabId(index, position));
  };
  useEffect(() => {
    if (!movedFocus) return;
    const until = performance.now() + MOVED_FOCUS_WAIT_MS;
    let frame = 0;
    const focusMoved = () => {
      const tab = movedTabElement.current();
      tab?.focus();
      if ((tab && document.activeElement === tab) || performance.now() > until) {
        setMovedFocus(null);
        // Focus the page if the new panel stays closed because Details has no item.
        if (!tab && document.activeElement === document.body) tabPanelRef.current?.focus();
        return;
      }
      frame = requestAnimationFrame(focusMoved);
    };
    focusMoved();
    return () => cancelAnimationFrame(frame);
  }, [movedFocus]);
  // What shows instead of a closed tab replaces its step in history, so Back doesn't return to the
  // closed tab's address. After the last tab, it's the empty panel, with the sidebar back.
  const closeTabs = useCallback(
    (closing: WorkspaceTab[], then?: WorkspaceTab | null) => {
      const keys = new Set(closing.map((tab) => tab.key));
      const shown = activeKey !== undefined && keys.has(activeKey);
      const closed = closeStoredTabs([...keys], shown, then?.key, afterClose);
      if (!closed) return null;
      setTabStatus(closedStatus(closing));
      if (closed.next) {
        void router.navigate({ href: closed.next.href, replace: true });
      } else if (shown) {
        if (maximized !== null) toggleMaximize();
        void router.navigate({ ...noTabsLink(nestParam), replace: true });
      }
      return closed;
    },
    [activeKey, afterClose, closeStoredTabs, maximized, nestParam, router, toggleMaximize],
  );
  // A tab moved to a side panel shows there; the main panel shows the tab `editor.tabAfterClose`
  // picks in its place, or its empty panel after its last tab. The panel it moved out of goes back
  // to its view. One moved back shows in the main panel, which a side panel over the page uncovers.
  const moveTabTo = (tab: WorkspaceTab, panel: PanelPosition) => {
    const from = tabPanel(tab);
    if (panel === from) return;
    moveTab(tab.key, panel);
    setMovedFocus({ key: tab.key });
    if (from === "left" && leftTabId === tab.id) setLeftTabId(null);
    if (from === "right" && rightTabId === tab.id) setRightTabId(null);
    // Over the page, the panel it left gets out of the way, as the sidebar does after an open.
    if (!sidebarBeside && from !== "main") (from === "left" ? closeLeft : closeRight)();
    if (panel !== "main") {
      showHeldIn(panel, tab.id);
      if (from !== "main" || tab.key !== activeKey) return;
      const next = tabAfterClose(mainTabs.filter((open) => open.key !== tab.key));
      if (next) {
        void router.navigate({ href: next.href, replace: true });
      } else {
        if (maximized !== null) restore();
        void router.navigate({ ...noTabsLink(nestParam), replace: true });
      }
      return;
    }
    void router.navigate({ href: tab.href, replace: showsNoTabs(router) });
  };
  const onTabMove = phone ? undefined : moveTabTo;
  // If the selected view moves, select its next neighbor or fall back to the last view.
  const moveViewTo = (view: PanelViewId, panel: SidePanelPosition) => {
    const from = panelOfView(panelLayout, view);
    if (panel === from) return;
    const next = movePanelView(panelLayout, view, panel);
    const place = panelLayout[from].indexOf(view);
    const after = next[from][place] ?? next[from].at(-1);
    if (after && viewIn(from) === view) chooseView(after);
    chooseView(view);
    setPanelLayout(next);
    (panel === "left" ? setLeftTabId : setRightTabId)(null);
    if (maximized !== null) restore();
    // Only one side panel can cover the page at a time.
    if (!sidebarBeside) (from === "left" ? closeLeft : closeRight)();
    (panel === "left" ? setLeftOpen : setRightOpen)(true);
    setMovedFocus({ view });
  };
  const switchPanels = (view: PanelViewId) => {
    const from = panelOfView(panelLayout, view);
    setPanelLayout({ left: panelLayout.right, right: panelLayout.left });
    switchPanelHistories(nest.id);
    for (const tab of leftHeld) moveTab(tab.key, "right");
    for (const tab of rightHeld) moveTab(tab.key, "left");
    setLeftTabId(rightTabId);
    setRightTabId(leftTabId);
    switchSides(sides.right.nothing);
    if (maximized !== null) restore();
    setMovedFocus({ view, panelClosed: !sides[from].shown });
    // Alternate the trailing non-breaking space so screen readers announce consecutive switches.
    setTabStatus((status) =>
      status === "Panels switched" ? `${status}\u00a0` : "Panels switched",
    );
  };
  openInPanelRef.current = (target, address, panel, newTab, given, found) => {
    const href = withoutBase(router.basepath, address);
    // When side panels cover the page, close any that would hide the chosen panel.
    // Restore the layout if another maximized panel hides the chosen one.
    const uncover = (to: PanelPosition) => {
      if (maximized !== null && maximized !== to) restore();
      if (sidebarBeside) return;
      if (to !== "left") closeLeft();
      if (to !== "right") closeRight();
    };
    // The item as the Nest last said, if it has: a link may name it only by its path, while its
    // tab is keyed by its ID. A new tab's page corrects the name as it shows.
    // A breadcrumb may give only a path. Check the parent folder’s cached listing for the ID so the
    // app can move the existing tab instead of opening a duplicate.
    const { path: at } = target;
    const cached =
      at === undefined ? null : queryClient.getQueryData(contentKeys.itemByPath(nest.id, at));
    const item =
      given ??
      found ??
      (isItemSummary(cached)
        ? cached
        : cachedSummary(
            queryClient.getQueriesData({ queryKey: [...contentKeys.nest(nest.id), "folder"] }),
            { path: at },
          ));
    const known = { id: target.id ?? item?.id, path: target.path };
    // With Explorer closed, a breadcrumb may give us only a path. Look up the item’s ID to find its
    // tab. The tab’s saved path can be stale after a rename.
    if (known.id === undefined && at !== undefined && found === undefined) {
      const open = (item: ItemSummary | null) =>
        openInPanelRef.current(target, address, panel, newTab, undefined, item);
      queryClient.fetchQuery(itemByPathQuery(nest.id, at)).then(open, () => open(null));
      return;
    }
    const existing = tabs.find((tab) => showsTarget(tab, known));
    if (existing) {
      // At the place in it the link asks for, if any, as an open keeps it (`useOpenInWorkspace`).
      const hash = href.split("#")[1] ?? "";
      const shown = hash
        ? { ...existing, href: `${existing.href.split("#")[0]}#${hash}` }
        : existing;
      if (shown !== existing) updateTab(existing.key, shown);
      // A new tab is never a second one for the item: its tab shows where it is, as a Ctrl+click
      // shows it. "Open in…" moves it, as "Move to…" does.
      const to = newTab ? tabPanel(existing) : panel;
      uncover(to);
      if (tabPanel(existing) !== to) moveTabTo(shown, to);
      else if (to !== "main" && (to === "left" ? leftTabId : rightTabId) === existing.id) {
        const sideRouter = sideRouters.current[to];
        if (sideRouter) void sideRouter.navigate({ href: shown.href });
        showHeldIn(to, existing.id);
      } else showTabWhereItIs(shown);
      return;
    }
    uncover(panel);
    if (panel === "main") {
      beginOpen(target, opensNewTab({ newTab }, snapshot?.values["editor.openInNewTab"] ?? false));
      void router.navigate({ href, replace: showsNoTabs(router) });
      return;
    }
    const path = item?.path ?? target.path ?? null;
    const held = holdTab(
      {
        key: known.id ?? path ?? href,
        label:
          path === "."
            ? nest.displayName
            : item
              ? itemTitle(item)
              : path === null
                ? href
                : baseName(path),
        kind: item ? contentKind(item) : path === "." ? "container" : "page",
        layout: item?.collectionLayout,
        path,
        href,
      },
      panel,
    );
    if (held.closed.length > 0) setTabStatus(closedStatus(held.closed));
    showHeldIn(panel, held.id);
  };

  const mainMaximize = useMemo(
    () => ({ maximized: maximized !== null, onToggle: () => toggleMaximize("main") }),
    [maximized, toggleMaximize],
  );
  // A held tab's row is the main panel's: its own Back and Forward and the panel's tabs, with no
  // other header. Its Maximize is in the page's own row, as in the main panel; as in a view's
  // header, there's none where the panel opens over the page.
  const heldTabRow = (
    position: SidePanelPosition,
    panelRouter: NidoRouter,
    held: WorkspaceTab[],
    shown: WorkspaceTab,
    show: (id: string) => void,
  ) => (
    // Each held tab has its own router, so its row and page start afresh with it.
    <PanelTabs
      key={shown.id}
      position={position}
      className="-mx-(--bar-padding-x) h-[calc(var(--panel-header-height)-var(--panel-edge-width))] min-w-0 flex-1 border-0 bg-transparent"
      router={panelRouter}
      tabs={held}
      activeTab={shown.key}
      onTabChange={(tab) => show(tab.id)}
      onTabsClose={closeTabs}
      canReopen={canReopen}
      onTabsReopen={reopenTabs}
      panelId={SIDE_VIEW_IDS[position]}
      onTabMove={onTabMove}
    />
  );
  const heldTabPage = (
    position: SidePanelPosition,
    panelRouter: NidoRouter,
    shown: WorkspaceTab,
  ) => (
    <PanelMaximizeContext
      key={shown.id}
      value={
        sidebarBeside
          ? { maximized: maximized === position, onToggle: () => toggleMaximize(position) }
          : null
      }
    >
      <PanelPage
        router={panelRouter}
        tab={shown}
        onTabChange={(next) => updateTab(shown.key, next)}
        onOtherTab={(match) => showOtherTab(shown.id, match)}
        onOpenInMain={openInMain[position]}
      />
    </PanelMaximizeContext>
  );
  closeMatchingRef.current = (match) => {
    const closing = tabs.filter(match);
    if (closing.length > 0) closeTabs(closing);
  };
  // After a shortcut, focus on a tab goes to the tab shown then, as it would from the tabs row.
  // Focus in the page, which the next one replaces, goes to the tab panel, so a tabs row Maximize
  // hides stays hidden; after the last tab, the empty panel's title takes it. Elsewhere, such as
  // in the sidebar, or when nothing closed or reopened, it stays, and `stayed` gets the tab shown.
  const tabShortcut = useCallback(
    (run: () => { shown: WorkspaceTab | null } | null, stayed?: (shown: WorkspaceTab) => void) => {
      const focused = document.activeElement;
      const onTab = focused?.getAttribute("role") === "tab";
      const inPage =
        !focused || focused === document.body || tabPanelRef.current?.contains(focused) === true;
      const done = run();
      if (!done) return;
      if (onTab && done.shown) setFocusRequest({ key: done.shown.key });
      else if (onTab || inPage) tabPanelRef.current?.focus();
      else if (done.shown) stayed?.(done.shown);
    },
    [],
  );
  const showSwitched = useCallback(
    (tab: WorkspaceTab, replace: boolean) => void router.navigate({ href: tab.href, replace }),
    [router],
  );
  const switchTab = useTabSwitch({
    tabs: mainTabs,
    activeKey: activeKey ?? null,
    order: snapshot?.values["editor.tabSwitchOrder"] ?? "most-recent",
    beginSwitch,
    endSwitch,
    show: showSwitched,
  });
  // Screen readers hear the tab switched to only when focus stays where it was; a tab or the tab
  // panel taking focus already names it.
  const switchShortcut = (step: 1 | -1, event: KeyboardEvent) =>
    tabShortcut(
      () => {
        const shown = switchTab(step, event.altKey ? "altKey" : "ctrlKey");
        return shown && { shown };
      },
      (shown) => setTabStatus(`Switched to ${tabNameInSentence(shown)}`),
    );
  const undoShortcut = (label: UndoLabel, event: KeyboardEvent) =>
    moves && pressUndoKey(queryClient, nest.id, label, event.target);
  useCommandShortcuts({
    "changes.undo": (event) => undoShortcut("Undo", event),
    "changes.redo": (event) => undoShortcut("Redo", event),
    "tabs.close": () => {
      // With no tab open, Ctrl+W in an app window goes on to close the window.
      if (tabs.length === 0) return false;
      tabShortcut(() => {
        const closed = activeTab ? closeTabs([activeTab]) : null;
        return closed && { shown: closed.next };
      });
    },
    "tabs.reopen": () =>
      tabShortcut(() => {
        const shown = reopenTabs();
        return shown && { shown };
      }),
    "tabs.next": (event) => switchShortcut(1, event),
    "tabs.previous": (event) => switchShortcut(-1, event),
  });
  // A closed tab's place goes with it, as does the place of an item another one replaced in its
  // tab, so an item opened again later starts afresh, at its opening zoom.
  useEffect(() => {
    const open = new Set(tabs.map((tab) => tab.key));
    forgetClosedTabs(nest.id, (key) => open.has(key));
    forgetClosedTabChats(nest.id, new Set(tabs.map((tab) => tab.id)));
  }, [nest.id, tabs]);
  // The empty panel's address with tabs open, typed or from history: the tab used last shows in
  // its place, and the panel never does.
  const noTabsShown = useMatch({ from: NO_TABS_ROUTE, shouldThrow: false }) !== undefined;
  const shownInstead = noTabsShown ? tabAfterClose(mainTabs) : null;
  const insteadHref = shownInstead?.href;
  useEffect(() => {
    if (insteadHref !== undefined) void router.navigate({ href: insteadHref, replace: true });
  }, [insteadHref, router]);
  // The tab whose address shows is current, even when its page doesn't load (an item deleted on
  // disk). An address without a tab changes nothing: its page places its tab when it shows.
  useEffect(() => {
    if (activeTab) showActive(activeTab.key);
  }, [activeTab, showActive]);

  /** Show the selected view or instructions for an empty panel. */
  const sideView = (position: SidePanelPosition) => {
    const { view } = sides[position];
    if (view === null || view === "details") {
      return (
        <div
          id={SIDE_VIEW_IDS[position]}
          role="tabpanel"
          aria-label={view === null ? "This panel is empty" : DETAILS_VIEW.label}
          className="flex min-h-0 flex-1 flex-col"
        >
          {view === null ? (
            <EmptyPanel
              onRestore={phone ? () => setPanelLayout(defaultPanelLayout()) : undefined}
            />
          ) : details ? (
            <DetailsView item={details} nestName={nest.displayName} onGone={unpick} />
          ) : (
            <NoDetails />
          )}
        </div>
      );
    }
    const { close } = position === "left" ? leftPanel : rightPanel;
    return (
      <SidebarOverlayContext value={sidebarBeside ? null : close}>
        <ListViews
          id={SIDE_VIEW_IDS[position]}
          context={view}
          openPaths={openPaths}
          onFolderOpenChange={setFolderOpen}
          pageOpenPaths={pageFolders.openPaths}
          onPageFolderOpenChange={pageFolders.setFolderOpen}
          activePath={activePath}
          newItemFolder={newFolder}
          selected={selected}
          onSelectedShown={markSelectionSeen}
          filters={listFilters}
          onFilterChange={setListFilter}
        />
      </SidebarOverlayContext>
    );
  };
  const sideViewHeader = (position: SidePanelPosition) => {
    const { view } = sides[position];
    // Return null to keep the top row in an empty panel.
    if (view === null) return null;
    return (
      <>
        {view === "details" ? (
          <DetailsViewHeader item={details} nestName={nest.displayName} />
        ) : (
          <ListViewsHeader maximized={maximized === position} />
        )}
        {sideMaximize(position)}
      </>
    );
  };
  // Put the open button above the activity bar or, on phones, in the main tab row.
  const openToggle = (position: SidePanelPosition) => (
    <PanelToggle
      position={position}
      action="open"
      empty={sides[position].nothing}
      onClick={() => (position === "left" ? leftPanel : rightPanel).setOpen(true)}
      ref={position === "left" ? openSidebarRef : undefined}
    />
  );
  const sidePanel = (position: SidePanelPosition) => {
    const left = position === "left";
    const panel = left ? leftPanel : rightPanel;
    const { held, view, shownTab, onlyNoDetails, nothing, shown } = sides[position];
    const setTabId = left ? setLeftTabId : setRightTabId;
    // A closed panel highlights no icon. Choosing a view or tab opens the panel with that
    // selection. Choosing the current view closes the panel unless it’s maximized. Use Restore to
    // leave maximized mode.
    const barFor = (closed: boolean) => (
      <PanelViewsBar
        position={position}
        layout={panelLayout}
        onLayoutChange={setPanelLayout}
        onMoveTo={phone ? undefined : moveViewTo}
        onSwitchPanels={phone ? undefined : switchPanels}
        current={closed ? null : view}
        onChoose={(chosen) => {
          if (!closed && !shownTab && chosen === view) {
            if (maximized !== position) panel.setOpen(false);
            return;
          }
          chooseView(chosen);
          if (chosen === "details" && shownTab && heldItem) {
            pick(heldItem, activeKey ?? null);
          }
          setTabId(null);
          if (closed) panel.setOpen(true);
        }}
        hideDetails={onlyNoDetails && (nothing || shownTab !== null) && heldItem === null}
        controls={SIDE_VIEW_IDS[position]}
        tabs={heldTabIcons({
          tabs: held,
          shown: closed ? undefined : shownTab?.key,
          onClose: (closing) => void closeTabs(closing),
          canReopen,
          onReopen: () => void reopenTabs(),
          onMove: onTabMove,
          moving: movedFromBar,
        })}
        currentTab={closed ? null : (shownTab?.id ?? null)}
        onChooseTab={closed ? (id) => showHeldIn(position, id) : setTabId}
      />
    );
    return (
      <SidePanelRouter position={position} tab={shownTab}>
        {(router) => (
          <>
            {router ? (
              <PassRouter router={router} onRouter={left ? setLeftRouter : setRightRouter} />
            ) : null}
            <SidePanel
              position={position}
              open={shown}
              onClose={panel.close}
              beside={sidebarBeside}
              width={panel.width}
              onWidthChange={panel.setWidth}
              hidden={maximized !== null && maximized !== position}
              maximized={maximized === position}
              className={cn(
                left && "bg-sidebar text-sidebar-foreground border-sidebar-border",
                // Only list views use the navigation font.
                !shownTab && view !== null && view !== "details" && "nido-ui-navigation",
              )}
              touchHandlers={left ? closeSwipe : closeRightSwipe}
              onResizeStart={sidePanelRoom(position)}
              {...(left
                ? { opener: openSidebarRef }
                : { returnFocus: () => tabPanelRef.current?.focus(), focusPanelOnOpen: true })}
              header={
                shownTab && router
                  ? heldTabRow(position, router, held, shownTab, setTabId)
                  : sideViewHeader(position)
              }
              toggle={(close) => <PanelToggle position={position} action="close" onClick={close} />}
              // Match the main panel’s tab row.
              topRow={sideTopRow(position, shownTab ? "bg-chrome" : undefined)}
              bar={barFor(false)}
              closed={phone ? undefined : { toggle: openToggle(position), bar: barFor(true) }}
            >
              {shownTab && router ? (
                <div
                  id={SIDE_VIEW_IDS[position]}
                  data-held-page
                  role="tabpanel"
                  aria-label={shownTab.label}
                  className="bg-canvas text-foreground flex min-h-0 flex-1 flex-col"
                >
                  {heldTabPage(position, router, shownTab)}
                </div>
              ) : (
                sideView(position)
              )}
            </SidePanel>
          </>
        )}
      </SidePanelRouter>
    );
  };

  return (
    <WorkspaceContext value={workspace}>
      <NewChatShortcut />
      <OutboxSender />
      <MaybeMoves moves={moves} onDropped={showDropped}>
        <main className="bg-chrome text-foreground h-app flex min-h-[520px] overflow-hidden max-sm:min-h-0 pointer-coarse:min-h-0">
          {sidePanel("left")}

          {/* Beside the side panels, it keeps as much room as they do, and they give way. */}
          <section
            data-panel="main"
            hidden={maximized === "left" || maximized === "right"}
            style={sidebarBeside ? { minWidth: PANEL_MIN_WIDTH } : undefined}
            className="bg-canvas relative flex min-w-0 flex-1 flex-col"
          >
            <PanelTabs
              position="main"
              data-maximize-row
              className={cn(tabsRowHidden && hiddenRowClasses("tabs", layout.revealed))}
              router={router}
              tabs={mainTabs}
              activeTab={activeTab?.key ?? null}
              onTabChange={(tab) => void router.navigate({ href: tab.href })}
              onTabsClose={closeTabs}
              canReopen={canReopen}
              onTabsReopen={reopenTabs}
              focusRequest={focusRequest}
              panelId={tabPanelId}
              onTabMove={onTabMove}
              // Opening a side panel is Restore's job while maximized. The left panel's overlay
              // opener stays, under the overlay, so focus can go back to it when it closes.
              toggles={
                phone && maximized === null
                  ? { left: openToggle("left"), right: openToggle("right") }
                  : undefined
              }
            />

            <TabHoldTip shown={phone && touch && mainTabs.length >= 2} />

            <div
              ref={tabPanelRef}
              id={tabPanelId}
              role="tabpanel"
              tabIndex={-1}
              aria-labelledby={activeTab ? workspaceTabId(activeIndex) : undefined}
              className="min-h-0 flex-1 outline-none"
              {...openSwipe}
            >
              <MaximizedLayoutContext value={layout}>
                <PanelMaximizeContext value={mainMaximize}>
                  {shownInstead || heldHere ? null : children}
                </PanelMaximizeContext>
              </MaximizedLayoutContext>
            </div>
          </section>
          {sidePanel("right")}
          <p role="status" className="sr-only">
            {announcement}
          </p>
          <p role="status" className="sr-only">
            {tabStatus}
          </p>
        </main>
      </MaybeMoves>
    </WorkspaceContext>
  );
}

/**
 * The context whose list the sidebar starts on: the one whose home view the address shows, or
 * whose Trash it shows.
 */
function contextAt({ pathname, search }: { pathname: string; search: object }): ActivityContext {
  if (pathname.endsWith("/projects")) return "projects";
  if (pathname.endsWith("/trash") && "show" in search) {
    if (search.show === "projects") return "projects";
    if (search.show === "pages") return "pages";
  }
  // The Explorer's Trash row opens the Trash on "All".
  return "explorer";
}

type Selection = SelectedItems & { while?: string | null; seen: boolean };

const NO_SELECTION: Selection = {
  list: "explorer",
  paths: new Set(),
  tintOpenItem: false,
  while: null,
  seen: false,
};

const PHONE = "(max-width: 639px)";

/** Hands `router` to `onRouter` while it's shown. */
function PassRouter({
  router,
  onRouter,
}: {
  router: NidoRouter;
  onRouter(router: NidoRouter | null): void;
}) {
  useEffect(() => {
    onRouter(router);
    return () => onRouter(null);
  }, [router, onRouter]);
  return null;
}

/** Views and held tabs share a tab panel ID on each side. */
const SIDE_VIEW_IDS = {
  left: "workspace-left-panel-view",
  right: "workspace-right-panel-view",
} as const satisfies Record<SidePanelPosition, string>;

/** How long just-uploaded items stay tinted in the Explorer once it's on screen. */
const UPLOADED_TINT_MS = 2000;

/** Maximum wait for a dropped item to appear before skipping its highlight. */
const DROPPED_WAIT_MS = 10_000;

/** How long focus waits for a moved tab to be able to take it, as a right panel closes. */
const MOVED_FOCUS_WAIT_MS = 1000;

/** What screen readers hear when `tabs` close. */
function closedStatus(tabs: WorkspaceTab[]): string {
  const [only] = tabs;
  return tabs.length === 1 && only
    ? `Closed ${tabNameInSentence(only)}`
    : `Closed ${tabs.length} tabs`;
}

/**
 * Provide the New menu and dialogs for sidebar and page items. Where the API allows file changes,
 * also handle renaming, moving items to trash, deleting, uploading, dragging, and unfinished moves.
 * After a successful drop, pass the sidebar list and the new paths to `onDropped`.
 */
function MaybeMoves({
  moves,
  onDropped,
  children,
}: {
  moves: boolean;
  onDropped(list: SidebarList, paths: readonly string[]): void;
  children: ReactNode;
}) {
  return (
    <NewItemProvider>
      {moves ? (
        <>
          <RenameProvider>
            <MoveToTrashProvider>
              <DeleteProvider>
                <UploadProvider>
                  <SeveralActionsProvider>
                    <Drags onDropped={onDropped}>{children}</Drags>
                  </SeveralActionsProvider>
                </UploadProvider>
              </DeleteProvider>
            </MoveToTrashProvider>
          </RenameProvider>
          <UnfinishedMoveToasts />
        </>
      ) : (
        children
      )}
    </NewItemProvider>
  );
}

/**
 * Report the new paths for each item moved or copied. For drops on Trash, use the same Move to trash
 * action as the menu for a single item or a selection.
 */
function Drags({
  onDropped,
  children,
}: {
  onDropped(list: SidebarList, paths: readonly string[]): void;
  children: ReactNode;
}) {
  const moveDropped = useMoveDropped();
  const trash = useTrashActions();
  const several = useSeveralActions();
  return (
    <ItemDragProvider
      onDrop={(drop) => moveDropped(drop, (paths) => onDropped(drop.list, paths))}
      onTrash={(items) => {
        const [item] = items;
        if (items.length > 1) several?.moveToTrash(items);
        else if (item) trash?.moveToTrash(item);
      }}
    >
      {children}
    </ItemDragProvider>
  );
}
