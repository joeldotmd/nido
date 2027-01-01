import { ActivityBar, moved, type ActivityBarTab, type SidePanelPosition } from "@nido/ui";
import type { ReactElement } from "react";
import { useOpenSettingsWindow } from "@/components/settings/settings-window-context";
import { DETAILS_VIEW, panelViews, type PanelLayout, type PanelViewId } from "./panel-views";
import { ViewContextMenu } from "./ViewContextMenu";

/**
 * Show views in layout order, with Details last and held tabs below the views.
 * Settings stays at the bottom of the left bar.
 *
 * Pass every view selection to `onChoose`, including clicks on the current view. The shell decides
 * whether to open or close the panel or switch views. The main panel stays on the same page.
 */
export function PanelViewsBar({
  position,
  layout,
  onLayoutChange,
  onMoveTo,
  onSwitchPanels,
  current,
  onChoose,
  hideDetails = false,
  controls,
  tabs,
  currentTab = null,
  onChooseTab,
}: {
  position: SidePanelPosition;
  layout: PanelLayout;
  onLayoutChange(layout: PanelLayout): void;
  /** Omit on phones to hide “Move to…” and the Details menu. */
  onMoveTo?(view: PanelViewId, panel: SidePanelPosition): void;
  /** Omit on phones. The view that opened the menu gets focus on the other side. */
  onSwitchPanels?(from: PanelViewId): void;
  /** The selected view, or `null` when the panel is closed or has no views. */
  current: PanelViewId | null;
  onChoose(view: PanelViewId): void;
  /** Hide the Details icon when it is the only view and has no item to show. */
  hideDetails?: boolean;
  /** ID of the tab panel controlled by this bar. */
  controls: string;
  tabs?: readonly ActivityBarTab[];
  currentTab?: string | null;
  onChooseTab?(id: string): void;
}) {
  const openSettings = useOpenSettingsWindow();
  const hasDetails = layout[position].includes("details");
  const ids = layout[position].filter((id) => id !== "details");
  const reorder = (order: PanelViewId[]) =>
    onLayoutChange({ ...layout, [position]: hasDetails ? [...order, "details"] : order });

  const contexts = panelViews(ids).map((view, index) => ({
    ...view,
    wrap: (button: ReactElement, held: boolean) => (
      <ViewContextMenu
        label={view.label}
        position={position}
        held={held}
        onMoveUp={index === 0 ? undefined : () => reorder(moved(ids, view.id, index - 1))}
        onMoveDown={
          index === ids.length - 1 ? undefined : () => reorder(moved(ids, view.id, index + 1))
        }
        onMoveTo={onMoveTo && ((panel) => onMoveTo(view.id, panel))}
        onSwitchPanels={onSwitchPanels && (() => onSwitchPanels(view.id))}
      >
        {button}
      </ViewContextMenu>
    ),
  }));
  // Details can only move between panels, so it has no menu on phones.
  const details = onMoveTo
    ? {
        ...DETAILS_VIEW,
        wrap: (button: ReactElement) => (
          <ViewContextMenu
            label={DETAILS_VIEW.label}
            position={position}
            held={false}
            onMoveTo={(panel) => onMoveTo("details", panel)}
            onSwitchPanels={onSwitchPanels && (() => onSwitchPanels("details"))}
          >
            {button}
          </ViewContextMenu>
        ),
      }
    : DETAILS_VIEW;

  return (
    <ActivityBar<PanelViewId>
      position={position}
      contexts={contexts}
      last={hasDetails && !hideDetails ? details : undefined}
      current={current}
      onChoose={onChoose}
      onReorder={reorder}
      controls={controls}
      actions={
        position === "left"
          ? [
              {
                id: "settings",
                label: "Settings",
                icon: "ui.settings",
                onClick: () => openSettings(),
              },
            ]
          : undefined
      }
      tabs={tabs}
      currentTab={currentTab}
      onChooseTab={onChooseTab}
    />
  );
}
