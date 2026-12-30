import { UiIcon } from "@nido/ui";

/** The kind of item a menu action creates. */
export type NewItemIconKind = "page" | "collection" | "container" | "file" | "project";

const ROLES = {
  page: "nido.page",
  collection: "ui.representation.collection",
  container: "nido.container.collapsed",
  file: "nido.file",
  project: "nido.project",
} as const;

/**
 * Use the menu’s icon color and size for actions that create items. The file and folder images in
 * `ItemIcon` have fixed colors.
 */
export function NewItemIcon({ kind }: { kind: NewItemIconKind }) {
  return <UiIcon icon={ROLES[kind]} />;
}
