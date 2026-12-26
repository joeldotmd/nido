import type { ItemSummary } from "@nido/core/content-contract";
import { useRef } from "react";
import type { IconRoleId } from "@nido/core/icon-roles";
import {
  Button,
  UiIcon,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@nido/ui";
import { ViewHiddenFilesItem } from "./ViewHiddenFiles";
import { WrapLinesItem } from "./WrapLines";
import {
  copyLinkHandler,
  ItemActionRows,
  type ItemActions,
  newItemActions,
  useCopyPathActions,
  useDownloadAddress,
  useUploadActions,
} from "./item-actions";
import { canRename, isNestTop, type RenamePlace, useMoveActions } from "./move/move-actions";
import { useNewItemActions } from "./new-item/new-item-rows";
import { usePageCopyActions } from "./page/use-page-copy";
import { useDeleteActions } from "./trash/DeleteProvider";
import { useTrashActions } from "./trash/MoveToTrashProvider";

/**
 * An item's "More actions" menu, on the editor's toolbar and on each Contents card and row, in the
 * order and groups of `ITEM_ACTION_GROUPS`. Given an `item` that can hold others, the New group
 * heads it: New page, made at once inside it, New folder and New file, which ask for the name in a
 * dialog, and New project, which opens its dialog with Location there (`useNewItemActions`).
 * With `barActions`, Favorite, Share and Copy link follow: on
 * Contents cards and rows always, and on the Page bar while it's too narrow for its buttons.
 * Copy link copies the address `link` gives; it's left out without one or where the browser has no
 * clipboard. Then, given its `item` in a Nest, Copy path and Copy full path, everywhere, with the
 * same clipboard rule (`useCopyPathActions`). For a Page, Copy Page contents and Copy as plain text
 * (`usePageCopyActions`). Then, given its `item`: Rename, which turns its name
 * in `renamePlace` into a field, and Move, which opens the dialog to pick its folder, except for
 * the Nest's top and where items can't be moved; Download, a file as it is and anything that
 * holds items as a zip; and Upload files and Upload folder into anything that holds items, where
 * uploads are on. In Source mode, Wrap lines comes next. History and View details always follow.
 * Last, in red, are Move to trash and Delete,
 * which asks first, except for the Nest's top and where items can't be moved. With
 * `viewHiddenFiles`, as for the folder Contents shows, View hidden files comes last.
 */
export function ItemActionsMenu({
  label,
  icon = "ui.item.more",
  onShowDetails,
  item,
  renamePlace,
  barActions = false,
  link,
  onOpenChange,
  viewHiddenFiles = false,
  wrapLines = false,
}: {
  label: string;
  icon?: IconRoleId;
  onShowDetails(): void;
  item?: ItemSummary | null;
  /** Where Rename edits the item's name. */
  renamePlace?: RenamePlace;
  barActions?: boolean;
  /** The item's public address, for Copy link. */
  link?: () => string;
  onOpenChange?(open: boolean): void;
  /** Whether View hidden files ends the menu: for the folder Contents shows. */
  viewHiddenFiles?: boolean;
  /** Show Wrap lines before History for files in Source mode. */
  wrapLines?: boolean;
}) {
  const moves = useMoveActions();
  const trash = useTrashActions();
  const deletes = useDeleteActions();
  const trigger = useRef<HTMLButtonElement>(null);
  // Rename's field and the New rows' dialog take focus, so the menu doesn't give it back to its
  // button as it closes.
  const renamed = useRef(false);
  const news = useNewItemActions(item, {
    returnFocus: () => trigger.current,
    onNaming: () => (renamed.current = true),
  });
  const download = useDownloadAddress(item);
  const upload = useUploadActions(item);
  const copies = usePageCopyActions(item);
  const movable = moves && item && canRename(item) ? { moves, item } : null;
  const copyLink = copyLinkHandler(link);
  const copyPaths = useCopyPathActions(item);
  const actions: ItemActions = {
    ...newItemActions(news),
    // Favorite does nothing yet, as on the bar.
    favorite: barActions ? {} : undefined,
    share: barActions ? {} : undefined,
    // Left out where it can't copy, as in the right-click menu.
    "copy-link": barActions && copyLink ? { onSelect: copyLink } : undefined,
    // On the Page bar too, which has no buttons for them.
    ...copyPaths,
    ...copies,
    rename:
      movable && renamePlace
        ? {
            onSelect() {
              renamed.current = true;
              movable.moves.rename(movable.item, renamePlace, trigger.current);
            },
          }
        : undefined,
    move: movable
      ? { onSelect: () => movable.moves.move(movable.item, trigger.current) }
      : undefined,
    download: download === undefined ? undefined : { download },
    ...upload,
    // History does nothing yet.
    history: {},
    details: { onSelect: onShowDetails },
    "move-to-trash":
      trash && item && !isNestTop(item) ? { onSelect: () => trash.moveToTrash(item) } : undefined,
    delete:
      deletes && item && !isNestTop(item)
        ? { onSelect: () => deletes.deleteItem(item, trigger.current) }
        : undefined,
  };
  // A modal menu would leave the page unclickable once the details it opens are closed.
  return (
    <DropdownMenu modal={false} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={label}>
          <UiIcon icon={icon} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (renamed.current) event.preventDefault();
          renamed.current = false;
        }}
      >
        <ItemActionRows
          Item={DropdownMenuItem}
          Separator={DropdownMenuSeparator}
          Shortcut={DropdownMenuShortcut}
          actions={actions}
          view={
            wrapLines ? (
              <WrapLinesItem
                CheckboxItem={DropdownMenuCheckboxItem}
                Shortcut={DropdownMenuShortcut}
              />
            ) : null
          }
        />
        {viewHiddenFiles ? (
          <>
            <DropdownMenuSeparator />
            <ViewHiddenFilesItem
              CheckboxItem={DropdownMenuCheckboxItem}
              Shortcut={DropdownMenuShortcut}
            />
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
