import { ICON_ROLES, type IconRoleId } from "@nido/core/icon-roles";

/**
 * Only these controls can show their default icons in the outline. Other icons become gray
 * placeholders.
 */
const CONTROLS = [
  "ui.navigation.back",
  "ui.navigation.forward",
  "ui.navigation.projects",
  "ui.navigation.trash",
  "ui.settings",
  "ui.sidebar.toggle",
  "ui.panel.right-toggle",
  "ui.panel.maximize",
  "ui.panel.restore",
  "ui.search",
  "ui.projection.explorer",
  "ui.projection.pages",
  "ui.projection.chats",
  "ui.tree.collapsed",
  "ui.tree.expanded",
  "ui.representation.page",
  "ui.representation.preview",
  "ui.representation.contents",
  "ui.representation.source",
  "ui.save.saved",
  "ui.save.saving",
  "ui.save.not-saved",
  "ui.action.add",
  "ui.action.close",
  "ui.action.copy",
  "ui.action.copy-link",
  "ui.action.details",
  "ui.action.favorite",
  "ui.action.more",
  "ui.action.share",
  "ui.action.show-more",
  "ui.action.show-less",
  "ui.item.more",
  "ui.list.filter",
  "ui.layout.grid",
  "ui.layout.list",
  "ui.sort.ascending",
  "ui.sort.descending",
  "ui.dropdown.indicator",
  "ui.chats.send",
] as const satisfies readonly IconRoleId[];

/**
 * Each entry matches a `data-ui-icon` value from `UiIcon`. Active variants have their own entries.
 * The outline stores indexes, so keep the SVGs in `outline-icons.txt` in this order, one per line.
 */
export const OUTLINE_ICONS: readonly string[] = CONTROLS.flatMap((icon) =>
  ICON_ROLES[icon].hasActiveState ? [icon, `${icon}:active`] : [icon],
);
