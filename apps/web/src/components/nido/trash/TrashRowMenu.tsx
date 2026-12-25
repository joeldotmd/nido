import { useRef, type ReactElement } from "react";
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { openKeyboardMenuUnder } from "../ItemContextMenu";

// The row's menu, from its "More actions" button and from a right click. "Delete" is offered only
// where items can be deleted.

type MenuProps = {
  disabled: boolean;
  onOpenInNewTab?(): void;
  onRestore(): void;
  /** Deletes the entry; focus goes back to `returnFocus`, what opened the menu, afterwards. */
  onDelete?(returnFocus: HTMLElement | null): void;
};

/** A trash row's "More actions" button and its menu. */
export function TrashRowMenu({ disabled, onOpenInNewTab, onRestore, onDelete }: MenuProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  // A modal menu would leave the page unclickable once the dialog it opens is closed.
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="icon-sm" aria-label="More actions">
          <UiIcon icon="ui.item.more" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onOpenInNewTab ? (
          <>
            <DropdownMenuItem onSelect={onOpenInNewTab}>
              <UiIcon icon="ui.action.open-new-tab" />
              Open in new tab
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem disabled={disabled} onSelect={onRestore}>
          <UiIcon icon="ui.action.restore" />
          Restore
        </DropdownMenuItem>
        {onDelete ? (
          <DropdownMenuItem
            variant="destructive"
            disabled={disabled}
            onSelect={() => onDelete(trigger.current)}
          >
            <UiIcon icon="ui.action.delete" />
            Delete
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same menu on a right click, or the Menu key, on `children`, the row. */
export function TrashRowContextMenu({
  disabled,
  onOpenInNewTab,
  onRestore,
  onDelete,
  children,
}: MenuProps & { children: ReactElement }) {
  // The row the menu opened on. Focus goes back to its name's link, the row's one stop for Tab.
  const row = useRef<HTMLElement | null>(null);
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => {
          row.current = event.currentTarget;
          openKeyboardMenuUnder(event, event.currentTarget);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="More actions">
        {onOpenInNewTab ? (
          <>
            <ContextMenuItem onSelect={onOpenInNewTab}>
              <UiIcon icon="ui.action.open-new-tab" />
              Open in new tab
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        <ContextMenuItem disabled={disabled} onSelect={onRestore}>
          <UiIcon icon="ui.action.restore" />
          Restore
        </ContextMenuItem>
        {onDelete ? (
          <ContextMenuItem
            variant="destructive"
            disabled={disabled}
            onSelect={() => onDelete(row.current?.querySelector("a") ?? null)}
          >
            <UiIcon icon="ui.action.delete" />
            Delete
          </ContextMenuItem>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
