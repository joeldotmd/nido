import { ActivityBar, moved, type ActivityBarTab, type SidePanelPosition } from "@nido/ui";
import type { ReactElement } from "react";
import { useOpenSettingsWindow } from "@/components/settings/settings-window-context";
import { pathLink } from "@/routes/item-address";
import { useOpenInWorkspace } from "./open-item";
import { DETAILS_VIEW, panelViews, type PanelLayout, type PanelViewId } from "./panel-views";
import { ViewContextMenu } from "./ViewContextMenu";
import { FIXED_TAB_KEYS, useWorkspace } from "./workspace-context";

/**
 * Show views in layout order, with Details last and held tabs below the views.
 * Settings stays at the bottom of the left bar.
 *
 * Choosing Explorer, Pages, or Projects also opens its home in the main panel unless a held
 * tab is active. Choosing a view keeps the panel open even when it overlays the page.
 */
export function PanelViewsBar({
  position,
  layout,
  onLayoutChange,
  onMoveTo,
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
  /** Omit on phones to hide “Move to…”. */
  onMoveTo?(view: PanelViewId, panel: SidePanelPosition): void;
  /** Selected view, or null if the panel has no views. */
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
  const { nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const openSettings = useOpenSettingsWindow();
  const hasDetails = layout[position].includes("details");
  const ids = layout[position].filter((id) => id !== "details");
  const reorder = (order: PanelViewId[]) =>
    onLayoutChange({ ...layout, [position]: hasDetails ? [...order, "details"] : order });

  const choose = (chosen: PanelViewId) => {
    onChoose(chosen);
    if (currentTab !== null) return;
    const options = { keepOverlay: true };
    // Chats and Details leave the main panel unchanged.
    if (chosen === "chats" || chosen === "details") return;
    if (chosen === "projects") {
      openInWorkspace(
        { id: FIXED_TAB_KEYS.projects },
        { to: "/n/$nest/projects", params: { nest: nestParam } },
        options,
      );
    } else if (chosen === "pages") {
      openInWorkspace(
        { id: FIXED_TAB_KEYS.pages },
        { to: "/n/$nest/pages", params: { nest: nestParam } },
        options,
      );
    } else {
      openInWorkspace({ path: "." }, pathLink(nestParam, "."), options);
    }
  };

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
          >
            {button}
          </ViewContextMenu>
        ),
      }
    : DETAILS_VIEW;

  return (
    <ActivityBar<PanelViewId>
      position={position}
      label={position === "left" ? undefined : "Right panel views"}
      contexts={contexts}
      last={hasDetails && !hideDetails ? details : undefined}
      current={current}
      onChoose={choose}
      onReorder={reorder}
      controls={controls}
      actions={
        position === "left"
          ? [{ id: "settings", label: "Settings", icon: "ui.settings", onClick: openSettings }]
          : undefined
      }
      tabs={tabs}
      currentTab={currentTab}
      onChooseTab={onChooseTab}
    />
  );
}
