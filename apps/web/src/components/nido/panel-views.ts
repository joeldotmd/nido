import type { ActivityBarContext, SidePanelPosition } from "@nido/ui";
import { ACTIVITY_CONTEXTS } from "./activity-contexts";
import type { ActivityContext } from "./workspace-types";

/**
 * A view a side panel shows: one of the left panel's lists, or Details on the right. A view looks
 * the same in whichever panel shows it.
 */
export type PanelViewId = ActivityContext | "details";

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

/**
 * Each side panel's views, top to bottom, and the one it starts on. The left panel's order is the
 * user's (`activityBar.order`).
 */
export const PANEL_POSITIONS = {
  left: { views: ACTIVITY_CONTEXTS.map((view) => view.id), defaultView: "explorer" },
  right: { views: [DETAILS_VIEW.id], defaultView: DETAILS_VIEW.id },
} as const satisfies Record<
  SidePanelPosition,
  { views: readonly PanelViewId[]; defaultView: PanelViewId }
>;
