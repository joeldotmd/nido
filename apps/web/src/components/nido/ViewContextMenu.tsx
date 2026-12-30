import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  type SidePanelPosition,
} from "@nido/ui";
import { useRef, type ReactElement } from "react";
import { openKeyboardMenuUnder } from "./ItemContextMenu";
import { MOVE_TO_PANELS, useClosingMenu, useMoveFocus } from "./TabMenus";

/**
 * Right-click, press the Menu key, or touch and hold a view icon to open its menu.
 * Close the menu when dragging starts. Missing callbacks disable “Move up” or “Move down”.
 * On phones, omit the callbacks for “Move to…” and “Switch panels” to hide both items.
 */
export function ViewContextMenu({
  label,
  position,
  held,
  onMoveUp,
  onMoveDown,
  onMoveTo,
  onSwitchPanels,
  children,
}: {
  label: string;
  /** The side panel the view is in. */
  position: SidePanelPosition;
  held: boolean;
  onMoveUp?(): void;
  onMoveDown?(): void;
  onMoveTo?(panel: SidePanelPosition): void;
  onSwitchPanels?(): void;
  children: ReactElement;
}) {
  const { open, onOpenChange, itemProps } = useClosingMenu();
  if (open && held) onOpenChange(false);
  const { finalFocus, moved, onOpenChange: onSubOpenChange } = useMoveFocus();
  // Let the icon in the new panel take focus when the menu closes.
  const leaving = useRef(false);
  return (
    <ContextMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => openKeyboardMenuUnder(event, event.currentTarget)}
      >
        <div className="flex">{children}</div>
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={`Actions for ${label}`}
        // Releasing the Menu key can also open the browser menu.
        onContextMenu={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          if (!leaving.current) return;
          leaving.current = false;
          event.preventDefault();
        }}
      >
        <ContextMenuItem {...itemProps} disabled={!onMoveUp} onSelect={onMoveUp}>
          Move up
        </ContextMenuItem>
        <ContextMenuItem {...itemProps} disabled={!onMoveDown} onSelect={onMoveDown}>
          Move down
        </ContextMenuItem>
        {onMoveTo ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuSub onOpenChange={onSubOpenChange}>
              <ContextMenuSubTrigger {...itemProps}>Move to…</ContextMenuSubTrigger>
              <ContextMenuSubContent finalFocus={finalFocus}>
                {MOVE_TO_PANELS.map((panel) =>
                  panel.position === "main" ? null : (
                    <ContextMenuCheckboxItem
                      key={panel.position}
                      {...itemProps}
                      checked={panel.position === position}
                      onCheckedChange={() => {
                        if (panel.position === position) return;
                        moved();
                        leaving.current = true;
                        onMoveTo(panel.position);
                      }}
                    >
                      {panel.label}
                    </ContextMenuCheckboxItem>
                  ),
                )}
              </ContextMenuSubContent>
            </ContextMenuSub>
          </>
        ) : null}
        {onSwitchPanels ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              {...itemProps}
              onSelect={() => {
                leaving.current = true;
                onSwitchPanels();
              }}
            >
              Switch panels
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
