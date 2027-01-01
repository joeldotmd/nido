import type { ItemSummary } from "@nido/core/content-contract";
import {
  type RenamePlace,
  useFocusAfterRename,
  useRenameGestures,
  useRenaming,
} from "./move/move-actions";
import { RenameField } from "./move/RenameField";
import { itemLink } from "@/routes/item-address";
import {
  openButtonHandlers,
  opensNewTab,
  useItemPublicLink,
  useOpenInPanel,
  useOpenItem,
} from "./open-item";
import { useWorkspace } from "./workspace-context";
import { SidebarEntry, type SidebarEntryProps } from "./SidebarEntry";
import { ItemContextMenu } from "./ItemContextMenu";
import { itemTitle } from "./item-labels";
import { useSelection } from "./several/item-selection";
import { SELECTED } from "./several/several-sentences";
import { useItemTrashKeys } from "./trash/use-item-trash-keys";

/**
 * A sidebar row that opens `item`: in the current tab, or in a new one on a middle-click, the
 * menu's "Open in new tab", or every time with `editor.openInNewTab` on. In lists with
 * `useItemSelection`, Ctrl+click or ⌘+click toggles the row and Shift+click selects a range.
 * Elsewhere, such as in search results, Ctrl+click and ⌘+click open a new tab. `onOpen` runs first
 * on a plain click, with that setting on too, such as closing the search the row came from. The
 * clicks for a new tab and the menu leave the search open to open more.
 *
 * Where items can be moved, F2 renames it in `place`, as does a double-click or double-tap: the
 * first click opens it, the second turns its name into a field. Its keys also move it to trash and
 * delete it (`useItemTrashKeys`). With `titled`, as in the Pages and Projects lists, its menu names
 * a Nido Page by its title, as its row does.
 */
export function ItemSidebarEntry({
  item,
  place,
  titled = false,
  onOpen,
  ...entry
}: Omit<
  SidebarEntryProps,
  "onClick" | "onAuxClick" | "onMouseDown" | "onContextMenu" | "field" | "buttonRef"
> & {
  item: ItemSummary;
  /** Which sidebar list it's in, for Rename. */
  place?: RenamePlace;
  titled?: boolean;
  onOpen?(): void;
}) {
  const { nestParam } = useWorkspace();
  const open = useOpenItem();
  const openIn = useOpenInPanel({ id: item.id, path: item.path }, itemLink(nestParam, item), item);
  const publicLink = useItemPublicLink();
  const renaming = useRenaming(item, place);
  const gestures = useRenameGestures(item, place);
  const keys = useItemTrashKeys(item, place, gestures.key);
  const focusRef = useFocusAfterRename(item.path, place);
  const selection = useSelection();
  // While a selection is active, each tap adds or removes an item. Ignore double-taps for renaming.
  const pointer = selection && selection.items.length > 0 ? {} : gestures.pointer;
  const handlers = openButtonHandlers((gesture) => {
    // Ctrl+click, ⌘+click and a middle-click leave this page as it is, search included.
    if (!opensNewTab({ gesture }, false)) onOpen?.();
    open(item, { gesture });
  });
  return (
    // The row's padding and arrow pass right-clicks to its main button, which opens the menu.
    <ItemContextMenu
      label={`Actions for ${titled ? itemTitle(item) : item.name}`}
      onOpenInNewTab={() => open(item, { newTab: true })}
      onOpenIn={openIn}
      link={() => publicLink(item)}
      item={item}
      place={place}
    >
      <SidebarEntry
        {...entry}
        {...handlers}
        {...keys}
        {...pointer}
        onDoubleClick={(event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
          pointer.onDoubleClick?.(event);
        }}
        aria-description={selection?.has(item.path) ? SELECTED : undefined}
        onClick={(event) => {
          if (selection?.press(item, event)) {
            // Focus the button explicitly in Safari so the item’s keyboard shortcuts work after a
            // click.
            event.currentTarget.focus({ preventScroll: true });
            return;
          }
          // A double-click's second click renames instead.
          if (event.detail > 1 && pointer.onDoubleClick) return;
          handlers.onClick(event);
        }}
        buttonRef={focusRef}
        field={renaming ? <RenameField renaming={renaming} /> : undefined}
      />
    </ItemContextMenu>
  );
}
