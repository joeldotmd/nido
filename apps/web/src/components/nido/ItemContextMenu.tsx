import type { ItemSummary } from "@nido/core/content-contract";
import { useContext, useRef, type MouseEvent, type ReactElement } from "react";
import {
  UiIcon,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@nido/ui";
import {
  copyLinkHandler,
  ItemActionRows,
  type ItemActions,
  newItemActions,
  useCopyPathActions,
  useDownloadAddress,
  useUploadActions,
} from "./item-actions";
import { DraggingContext } from "./drag/item-drags";
import { canRename, isNestTop, type RenamePlace, useMoveActions } from "./move/move-actions";
import { useNewItemActions } from "./new-item/new-item-rows";
import { OpenInPanelMenu } from "./OpenInPanelMenu";
import { usePageCopyActions } from "./page/use-page-copy";
import { useSelectionRows } from "./several/item-selection";
import { useDeleteActions } from "./trash/DeleteProvider";
import { useTrashActions } from "./trash/MoveToTrashProvider";
import { WorkspaceContext, type PanelPosition } from "./workspace-context";

/**
 * Some browsers open a right-click menu from the keyboard (the Menu key, Shift+F10) with no
 * pointer position, which would put the menu in the window's corner. This opens it under `item`
 * instead, by sending the right-click again from there.
 */
export function openKeyboardMenuUnder(event: MouseEvent<HTMLElement>, item: HTMLElement) {
  // Something inside the item handled it, so neither the menu nor the browser's opens.
  if (event.defaultPrevented) return;
  if (event.clientX !== 0 || event.clientY !== 0) return;
  const box = item.getBoundingClientRect();
  if (box.left === 0 && box.bottom === 0) return;
  event.preventDefault();
  openMenuUnder(item);
}

/** Opens `item`'s right-click menu under it, by sending a right-click from its bottom left. */
export function openMenuUnder(item: HTMLElement) {
  const box = item.getBoundingClientRect();
  item.dispatchEvent(
    new window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: box.left,
      clientY: box.bottom,
    }),
  );
}

/**
 * An item's right-click menu, named `label`, on `children` (one element that takes the trigger's
 * props, such as a link or a `SidebarEntry`), since the browser's own menu no longer shows. It
 * lists the item's actions in the order and groups of `ITEM_ACTION_GROUPS`, as More actions does,
 * each with its icon, under "Open in new tab" and "Open in…" in a group of their own when given. Given its `item`,
 * it has every action that applies to it, wherever it shows:
 *
 * - The New group, on an item that can hold others: New page, made at once inside it, and New
 *   folder and New file, which start the name field inside it in the Explorer and ask for the
 *   name in a dialog anywhere else, and New project, which opens its dialog with Location there
 *   (`useNewItemActions`).
 * - Favorite and Share, as on the Page bar (Share isn't available yet).
 * - Copy link, given `link`, its public address; left out where the browser has no clipboard, as
 *   on an address that isn't secure. Then, in a Nest, Copy path and Copy full path
 *   (`useCopyPathActions`), with the same rule.
 * - For a Page, Copy Page contents and Copy as plain text (`usePageCopyActions`).
 * - Rename, given the `place` it's shown, which turns its name there into a field, and Move, which
 *   opens the dialog to pick its folder. Neither shows for the Nest's top or where items can't be
 *   moved. In a Nest, Download: a file as it is, anything that holds items as a zip. Upload files
 *   and Upload folder into anything that holds items, where uploads are on.
 * - History, which does nothing yet, and, in a Nest, View details.
 * - Move to trash and Delete, in red, except for the Nest's top and where items can't be moved.
 *   Delete asks first.
 * - In lists that support selection, Select or Deselect comes first. If the user opens the menu on
 *   one of several selected items, `useSelectionRows` supplies the group menu instead.
 *
 * It's shadcn's ContextMenu, so Base UI handles the keyboard and focus. The Menu key and Shift+F10
 * open it too; when the browser gives no position for that, it opens under the item. Focus goes
 * back to the item when the menu closes, unless a click moved focus elsewhere. Starting a drag
 * closes the menu, even when the same finger opened it.
 */
export function ItemContextMenu({
  label,
  onOpenInNewTab,
  onOpenIn,
  link,
  item,
  place,
  children,
}: {
  label: string;
  onOpenInNewTab?: () => void;
  /** Pass the handler from `useOpenInPanel()`. Omit it to hide “Open in…”. */
  onOpenIn?: (panel: PanelPosition) => void;
  link?: () => string;
  item?: ItemSummary;
  place?: RenamePlace;
  children: ReactElement;
}) {
  const dragging = useContext(DraggingContext);
  const moves = useMoveActions();
  const trash = useTrashActions();
  const deletes = useDeleteActions();
  // The element the menu opened on, for Rename and Move to give focus back to. Not a ref: `SidebarEntry`
  // keeps its button's ref for itself.
  const trigger = useRef<HTMLElement | null>(null);
  // Rename's field, and the New rows' field or dialog, take focus, so the menu doesn't give it back
  // to the item as it closes.
  const renamed = useRef(false);
  const news = useNewItemActions(item, {
    returnFocus: () => trigger.current,
    onNaming: (naming = true) => (renamed.current = naming),
  });
  const workspace = useContext(WorkspaceContext);
  const download = useDownloadAddress(item);
  const upload = useUploadActions(item);
  const copies = usePageCopyActions(item);
  const movable = moves && item && canRename(item) ? { moves, item } : null;
  const all = item ?? null;
  const copyLink = copyLinkHandler(link);
  const copyPaths = useCopyPathActions(item);
  const { select, group } = useSelectionRows(item, () => trigger.current);
  const own: ItemActions = {
    ...select,
    ...newItemActions(news),
    // Favorite does nothing yet, as on the Page bar.
    favorite: all ? {} : undefined,
    share: all ? {} : undefined,
    "copy-link": copyLink ? { onSelect: copyLink } : undefined,
    ...copyPaths,
    ...copies,
    rename:
      movable && place
        ? {
            onSelect() {
              renamed.current = true;
              movable.moves.rename(movable.item, place, trigger.current);
            },
          }
        : undefined,
    move: movable
      ? { onSelect: () => movable.moves.move(movable.item, trigger.current) }
      : undefined,
    download: all && download !== undefined ? { download } : undefined,
    ...upload,
    // History does nothing yet.
    history: all ? {} : undefined,
    details: all && workspace ? { onSelect: () => workspace.showDetails(all) } : undefined,
    "move-to-trash":
      trash && all && !isNestTop(all) ? { onSelect: () => trash.moveToTrash(all) } : undefined,
    delete:
      deletes && all && !isNestTop(all)
        ? { onSelect: () => deletes.deleteItem(all, trigger.current) }
        : undefined,
  };
  return (
    <ContextMenu modal={false} forceClosed={dragging}>
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => {
          trigger.current = event.currentTarget;
          openKeyboardMenuUnder(event, event.currentTarget);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={group?.label ?? label}
        // Let the drag find the folder under the pointer while the menu fades out.
        className="data-closed:pointer-events-none"
        onCloseAutoFocus={(event) => {
          if (renamed.current) event.preventDefault();
          renamed.current = false;
        }}
      >
        {group ? <ContextMenuLabel>{group.label}</ContextMenuLabel> : null}
        <ItemActionRows
          Item={ContextMenuItem}
          Separator={ContextMenuSeparator}
          Shortcut={ContextMenuShortcut}
          actions={group?.actions ?? own}
          first={
            !group && (onOpenInNewTab || onOpenIn) ? (
              <>
                {onOpenInNewTab ? (
                  <ContextMenuItem onSelect={onOpenInNewTab}>
                    <UiIcon icon="ui.action.open-new-tab" />
                    Open in new tab
                  </ContextMenuItem>
                ) : null}
                {onOpenIn ? (
                  <OpenInPanelMenu
                    Sub={ContextMenuSub}
                    SubTrigger={ContextMenuSubTrigger}
                    SubContent={ContextMenuSubContent}
                    Item={ContextMenuItem}
                    onOpenIn={onOpenIn}
                  />
                ) : null}
              </>
            ) : null
          }
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}
