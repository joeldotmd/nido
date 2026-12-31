import type { ActivityBarTab, SidePanelPosition } from "@nido/ui";
import { useCallback, useState, type ReactNode } from "react";
import type { NidoRouter } from "@/routes/router";
import { readStored, writeStored } from "@/lib/browser-storage";
import { ItemIcon } from "./ItemIcon";
import { usePanelRouterFor } from "./PanelPage";
import { TabContextMenu } from "./TabMenus";
import type { PanelPosition, WorkspaceTab } from "./workspace-context";

const isTabId = (value: unknown): value is string => typeof value === "string";

// The right panel's key predates the left panel holding tabs.
const SHOWN_KEYS = {
  left: (nestId: string) => `nido.leftPanelTab.${nestId}`,
  right: (nestId: string) => `nido.rightPanelTab.${nestId}`,
} as const satisfies Record<SidePanelPosition, (nestId: string) => string>;

/**
 * The ID of the held tab the side panel at `position` shows, in place of its view, and what sets
 * it; null shows the view. Kept for this window, so a reload shows what showed before, and a panel
 * opens on what it showed when it closed.
 */
export function useShownHeldTab(
  nestId: string,
  position: SidePanelPosition,
): [string | null, (id: string | null) => void] {
  const key = SHOWN_KEYS[position](nestId);
  const [shown, setShownState] = useState(() => readStored(key, isTabId, "sessionStorage") ?? null);
  const setShown = useCallback(
    (id: string | null) => {
      writeStored(key, id, "sessionStorage");
      setShownState(id);
    },
    [key],
  );
  return [shown, setShown];
}

/**
 * The icons a side panel's activity bar shows for the tabs it holds, under its views: the item's
 * icon, its name as the tooltip, and the tab's menu on a right-click or the Menu key.
 */
export function heldTabIcons({
  tabs,
  shown,
  onClose,
  canReopen,
  onReopen,
  onMove,
  moving,
}: {
  tabs: WorkspaceTab[];
  /** The key of the held tab the panel shows, if any. */
  shown: string | undefined;
  onClose(tabs: WorkspaceTab[]): void;
  canReopen: boolean;
  onReopen(): void;
  /** Moves a tab to another panel; without it, as on a phone, there's no "Move to…". */
  onMove?(tab: WorkspaceTab, panel: PanelPosition): void;
  /**
   * Set while a move from an icon's menu is on its way: the move draws the bar again before the
   * menu closes, so the menu reads it then. Focus goes to the moved tab, not back to the icon.
   */
  moving: { current: boolean };
}): ActivityBarTab[] {
  return tabs.map((tab) => ({
    id: tab.id,
    label: tab.label,
    icon: (
      <ItemIcon
        kind={tab.kind}
        name={tab.label}
        layout={tab.layout}
        path={tab.path}
        size="activity-bar"
      />
    ),
    wrap: (button) => (
      <TabContextMenu
        tab={tab}
        shown={tab.key === shown}
        tabs={tabs}
        onClose={onClose}
        canReopen={canReopen}
        onReopen={onReopen}
        onCloseAutoFocus={(event) => {
          if (!moving.current) return;
          moving.current = false;
          event.preventDefault();
        }}
        onMove={
          onMove &&
          ((moved, panel) => {
            moving.current = true;
            onMove(moved, panel);
          })
        }
      >
        <div className="flex">{button}</div>
      </TabContextMenu>
    ),
  }));
}

/**
 * Gives `children` the router of the side panel at `position` for `tab`, the held tab it shows,
 * or null while it shows a view (`usePanelRouterFor`), so the panel's tab row and page share one
 * history. The panel inside stays as it is while the tab comes and goes.
 */
export function SidePanelRouter({
  position,
  tab,
  children,
}: {
  position: SidePanelPosition;
  tab: WorkspaceTab | null;
  children(router: NidoRouter | null): ReactNode;
}) {
  return children(usePanelRouterFor(position, tab));
}
