import { UiIcon } from "@nido/ui";
import type { ComponentType, ReactNode } from "react";
import { MOVE_TO_PANELS } from "./TabMenus";
import type { PanelPosition } from "./workspace-context";

/** A menu's own submenu parts, from shadcn's DropdownMenu or ContextMenu. */
type MenuParts = {
  Sub: ComponentType<{ children: ReactNode }>;
  SubTrigger: ComponentType<{ children: ReactNode }>;
  SubContent: ComponentType<{ children: ReactNode }>;
  Item: ComponentType<{ onSelect?(): void; children: ReactNode }>;
};

/**
 * Item and page link menus share “Open in…”. Keep the destinations in the same order as “Move to…”
 * on a tab.
 */
export function OpenInPanelMenu({
  Sub,
  SubTrigger,
  SubContent,
  Item,
  onOpenIn,
}: MenuParts & { onOpenIn(panel: PanelPosition): void }) {
  return (
    <Sub>
      <SubTrigger>
        <UiIcon icon="ui.panel.right-toggle" />
        Open in…
      </SubTrigger>
      <SubContent>
        {MOVE_TO_PANELS.map(({ position, label }) => (
          <Item key={position} onSelect={() => onOpenIn(position)}>
            {label}
          </Item>
        ))}
      </SubContent>
    </Sub>
  );
}
