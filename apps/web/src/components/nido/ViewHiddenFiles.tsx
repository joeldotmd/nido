import type { ComponentType, ReactNode } from "react";
import { showHiddenShortcutHint, useShowHidden } from "./use-show-hidden";

/**
 * "View hidden files" as a menu row, checked while hidden files show, with its shortcut. It sits in
 * More actions and in a right-click menu, so each menu passes its own row parts (`CheckboxItem`,
 * `Shortcut`).
 */
export function ViewHiddenFilesItem({
  CheckboxItem,
  Shortcut,
}: {
  CheckboxItem: ComponentType<{
    checked: boolean;
    onCheckedChange(checked: boolean): void;
    children: ReactNode;
  }>;
  Shortcut: ComponentType<{ className?: string; children: ReactNode }>;
}) {
  const [showHidden, setShowHidden] = useShowHidden();
  return (
    <CheckboxItem checked={showHidden} onCheckedChange={(checked) => setShowHidden(checked)}>
      <span>View hidden files</span>
      <Shortcut className="pl-4">{showHiddenShortcutHint()}</Shortcut>
    </CheckboxItem>
  );
}
