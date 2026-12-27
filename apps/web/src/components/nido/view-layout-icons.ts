import type { ViewLayout } from "@nido/core/fields-contract";
import type { IconRoleId } from "@nido/core/icon-roles";

/** View tabs and Collection icons share the same layout icons. */
export const VIEW_LAYOUT_ICONS: Record<ViewLayout | "gallery", IconRoleId> = {
  table: "ui.layout.table",
  list: "ui.layout.list",
  board: "ui.layout.board",
  calendar: "ui.layout.calendar",
  timeline: "ui.layout.timeline",
  gallery: "ui.layout.grid",
};

export const isViewLayout = (value: unknown): value is ViewLayout =>
  typeof value === "string" && Object.hasOwn(VIEW_LAYOUT_ICONS, value);
