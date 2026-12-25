import { isRecord, type SidePanelPosition } from "@nido/ui";
import { createMemoryHistory, RouterProvider, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createNidoRouter, type NidoRouter } from "@/routes/router";
import { InPanel } from "./in-panel";
import { showsTarget } from "./use-workspace-tabs";
import {
  useWorkspace,
  WorkspaceContext,
  type WorkspaceContextValue,
  type WorkspaceTab,
} from "./workspace-context";

/** The path form's route, `open?path=`, which moves on to the item's address. */
const PATH_FORM = "/n/$nest/open";

/** A side panel's history in this window: its addresses, with the app's base, and the shown one. */
type PanelHistory = { entries: string[]; index: number };

const historyKey = (nestId: string, position: SidePanelPosition) =>
  `nido.panelHistory.${nestId}.${position}`;

const isPanelHistory = (value: unknown): value is PanelHistory =>
  isRecord(value) &&
  Array.isArray(value.entries) &&
  value.entries.length > 0 &&
  value.entries.every((entry) => typeof entry === "string") &&
  typeof value.index === "number" &&
  Number.isInteger(value.index) &&
  value.index >= 0 &&
  value.index < value.entries.length;

function readHistory(key: string): PanelHistory | null {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return isPanelHistory(saved) ? saved : null;
  } catch {
    return null;
  }
}

function keepHistory(key: string, history: PanelHistory) {
  try {
    sessionStorage.setItem(key, JSON.stringify(history));
  } catch {
    // A full or blocked storage only costs Back after a reload.
  }
}

/** Each panel router's history as `usePanelRouter` keeps it. */
const panelHistories = new WeakMap<NidoRouter, { current: PanelHistory }>();

/** The address of the step before the one `router` shows, with the app's base, if it has one. */
function stepBefore(router: NidoRouter): string | null {
  const history = panelHistories.get(router)?.current;
  return history && history.index > 0 ? (history.entries[history.index - 1] ?? null) : null;
}

/** `href`, an address as the router reads it, with the app's base in front, as history keeps it. */
const withBase = (basepath: string, href: string) => `${basepath.replace(/\/$/, "")}${href}`;

/**
 * The router of the side panel at `position`, for `PanelPage`: the app's routes on a history of
 * the panel's own, so its links, Back and Forward move only the panel. It starts at `href`, an
 * address as the router reads it. The history is kept for this window (`sessionStorage`), so Back
 * still works after a reload; a history left at another address starts over.
 */
export function usePanelRouter(position: SidePanelPosition, href: string): NidoRouter {
  const { nest } = useWorkspace();
  const app = useRouter();
  const key = historyKey(nest.id, position);
  const [{ router, kept }] = useState(() => {
    const first = withBase(app.basepath, href);
    const saved = readHistory(key);
    const started =
      saved && saved.entries[saved.index] === first ? saved : { entries: [first], index: 0 };
    const history = createMemoryHistory({ initialEntries: [...started.entries] });
    // An `initialIndex` of 0 reads as none, so the history starts at its last step and goes back.
    history.go(started.index - (started.entries.length - 1));
    const router = createNidoRouter({ basepath: app.options.basepath, history });
    const kept = { current: started };
    panelHistories.set(router, kept);
    return { router, kept };
  });

  // Kept as the history moves: a push drops the steps ahead of it, as a browser's does.
  useEffect(() => {
    keepHistory(key, kept.current);
    return router.history.subscribe(({ location, action }) => {
      const index = location.state.__TSR_index;
      const entries = kept.current.entries.slice(0, action.type === "PUSH" ? index : undefined);
      entries[index] = location.href;
      kept.current = { entries, index };
      keepHistory(key, kept.current);
    });
  }, [key, router, kept]);

  return router;
}

/**
 * Draws `tab`'s page in a side panel from `router` (`usePanelRouter`), not from the browser's
 * address. The page's mode and place are the tab's, and what it opens opens in the tab.
 * `onTabChange` gets the tab as its page shows it: its address, label, kind and path.
 *
 * An item has one tab, so it's never drawn twice: an item another tab holds, reached here by an
 * open, a link or Back, shows in that tab where it is (`onOtherTab`, given what picks it, which
 * says whether one did), and this tab stays at its address.
 */
export function PanelPage({
  router,
  tab,
  onTabChange,
  onOtherTab,
}: {
  router: NidoRouter;
  tab: WorkspaceTab;
  onTabChange(tab: WorkspaceTab): void;
  onOtherTab(match: (tab: WorkspaceTab) => boolean): boolean;
}) {
  const workspace = useWorkspace();
  const shown = useRef(tab);
  shown.current = tab;
  const changeTab = useRef(onTabChange);
  changeTab.current = onTabChange;
  const otherTab = useRef(onOtherTab);
  otherTab.current = onOtherTab;
  // The last address this tab's own page reported itself at. The tab takes an address as it
  // resolves, before its page says whose it is, so that address may be another tab's item.
  const own = useRef(tab.href);

  // This tab goes back to its own address: Back, when it's the step before, so no step is left
  // that Back would do nothing at; otherwise in the step's place.
  const stay = useCallback(() => {
    const href = own.current;
    if (stepBefore(router) === withBase(router.basepath, href)) router.history.back();
    else void router.navigate({ href, replace: true, resetScroll: false });
  }, [router]);

  // The tab follows its page's address, as a new mode, a followed link or Back changes it.
  useEffect(
    () =>
      router.subscribe("onResolved", ({ toLocation }) => {
        if (toLocation.href === shown.current.href) return;
        if (otherTab.current((open) => open.href === toLocation.href)) return stay();
        // The path form moves on to the item's address, which the tab takes. It keeps one only
        // where its page reports itself (`showTab`).
        if (router.state.matches.some((match) => match.routeId === PATH_FORM)) return;
        changeTab.current({ ...shown.current, href: toLocation.href });
      }),
    [router, stay],
  );

  const panelWorkspace = useMemo<WorkspaceContextValue>(
    () => ({
      ...workspace,
      showTab: (page) => {
        if (page.key !== shown.current.key && otherTab.current((open) => open.key === page.key)) {
          stay();
          return;
        }
        own.current = router.state.location.href;
        changeTab.current({ ...shown.current, ...page, href: own.current });
      },
      showHeldTab: (target) => otherTab.current((open) => showsTarget(open, target)),
      // The tab keeps an address that shows an error; nothing else here holds it.
      showNoTab: () => undefined,
      // What's opened here opens in this tab: a side panel holds one tab for now.
      beginOpen: () => undefined,
      tabAddress: () => null,
      tabFor: (key) => (key === shown.current.key ? shown.current : null),
    }),
    [workspace, router, stay],
  );

  return (
    <InPanel value>
      <WorkspaceContext value={panelWorkspace}>
        <RouterProvider router={router} />
      </WorkspaceContext>
    </InPanel>
  );
}

/**
 * Gives `children` the router of the side panel at `position` for `tab` (`usePanelRouter`), so a
 * panel's tab row and its page share one history. Keyed by the tab, a new tab starts a new one.
 */
export function WithPanelRouter({
  position,
  tab,
  children,
}: {
  position: SidePanelPosition;
  tab: WorkspaceTab;
  children(router: NidoRouter): ReactNode;
}) {
  return children(usePanelRouter(position, tab.href));
}
