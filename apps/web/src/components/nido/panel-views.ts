import type { PanelLayout, PanelViewId } from "@nido/core/setting-choices";
import type { ActivityBarContext, SidePanelPosition } from "@nido/ui";
import { ACTIVITY_CONTEXTS } from "./activity-contexts";

export type { PanelLayout, PanelViewId };

/** Details: the shown tab's item, or the one "View details" picked, with its icon and name as its header. */
export const DETAILS_VIEW: ActivityBarContext<"details"> = {
  id: "details",
  label: "Details",
  icon: "ui.action.details",
};

const VIEWS: readonly ActivityBarContext<PanelViewId>[] = [...ACTIVITY_CONTEXTS, DETAILS_VIEW];

/** The views with these IDs, in this order: each one's name, which its tooltip and screen readers give, and its icon. */
export function panelViews(ids: readonly PanelViewId[]): ActivityBarContext<PanelViewId>[] {
  return ids.flatMap((id) => VIEWS.find((view) => view.id === id) ?? []);
}

/** Find the panel that holds this view in the current layout. */
export function panelOfView(layout: PanelLayout, view: PanelViewId): SidePanelPosition {
  return layout.right.includes(view) ? "right" : "left";
}
