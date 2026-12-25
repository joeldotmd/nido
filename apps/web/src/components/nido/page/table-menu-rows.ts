import type { IconRoleId } from "@nido/core/icon-roles";
import type { ColumnAction, ColumnAlignment } from "./table-columns";
import type { RowAction } from "./table-rows";

/** The rows of a table's menus, on desktop (`TableMenus`) and on a phone (`PhoneTableMenus`). */

export type MenuRow<Action> = { action: Action; label: string; icon: IconRoleId };

/** The row's menu, in its groups, in this order. */
export const ROW_GROUPS: MenuRow<RowAction>[][] = [
  [
    { action: "insert-above", label: "Insert row above", icon: "ui.table.row.insert-above" },
    { action: "insert-below", label: "Insert row below", icon: "ui.table.row.insert-below" },
  ],
  [
    { action: "move-up", label: "Move row up", icon: "ui.table.row.move-up" },
    { action: "move-down", label: "Move row down", icon: "ui.table.row.move-down" },
  ],
  [
    { action: "duplicate", label: "Duplicate row", icon: "ui.table.row.duplicate" },
    { action: "clear", label: "Clear contents", icon: "ui.table.row.clear" },
  ],
  [{ action: "delete", label: "Delete row", icon: "ui.table.row.delete" }],
];

/** The column's menu, in its groups, in this order; the alignment comes between. */
export const COLUMN_GROUPS_BEFORE: MenuRow<ColumnAction>[][] = [
  [
    { action: "insert-left", label: "Insert column left", icon: "ui.table.column.insert-left" },
    { action: "insert-right", label: "Insert column right", icon: "ui.table.column.insert-right" },
  ],
  [
    { action: "move-left", label: "Move column left", icon: "ui.table.column.move-left" },
    { action: "move-right", label: "Move column right", icon: "ui.table.column.move-right" },
  ],
];
export const ALIGNMENTS: MenuRow<ColumnAlignment>[] = [
  { action: "left", label: "Align left", icon: "ui.table.column.align-left" },
  { action: "center", label: "Align center", icon: "ui.table.column.align-center" },
  { action: "right", label: "Align right", icon: "ui.table.column.align-right" },
];
export const COLUMN_GROUPS_AFTER: MenuRow<ColumnAction>[][] = [
  [
    { action: "duplicate", label: "Duplicate column", icon: "ui.table.column.duplicate" },
    { action: "clear", label: "Clear contents", icon: "ui.table.column.clear" },
  ],
  [{ action: "delete", label: "Delete column", icon: "ui.table.column.delete" }],
];
