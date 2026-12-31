import type { ItemSummary } from "@nido/core/content-contract";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { itemLink } from "@/routes/item-address";
import { useFocusAfterRename, useRenameGestures, useRenaming } from "./move/move-actions";
import { RenameField } from "./move/RenameField";
import { useItemPublicLink, useNewTabLink, useOpenInPanel } from "./open-item";
import { ItemContextMenu } from "./ItemContextMenu";
import { useSelection } from "./several/item-selection";
import { SELECTED } from "./several/several-sentences";
import { useItemTrashKeys } from "./trash/use-item-trash-keys";
import { useWorkspace } from "./workspace-context";

/**
 * A link that opens `item`, as Contents mode's cards and rows do: in the current tab, or in a new
 * tab (not the browser's) on a middle-click, the right-click menu's "Open in new tab", or with
 * `editor.openInNewTab` on. Ctrl+click, ⌘+click and Shift+click select it where the list supports
 * selection, and otherwise the first two open a new tab. Its right-click menu also has the item's
 * other actions, in More actions' order, Copy link among them. Mark the link with `data-entry-main`
 * so a drag can start on the link itself. Where items can be moved, F2 and the menu's Rename turn
 * its name into a field, in its place, and its keys move it to trash and delete it
 * (`useItemTrashKeys()`).
 */
export function ItemLink({
  item,
  className,
  children,
}: {
  item: ItemSummary;
  className?: string;
  children: ReactNode;
}) {
  const { nestParam } = useWorkspace();
  const destination = itemLink(nestParam, item);
  const target = { id: item.id, path: item.path };
  const { openInNewTab, handlers } = useNewTabLink(target, destination, item);
  const openIn = useOpenInPanel(target, destination, item);
  const publicLink = useItemPublicLink();
  const renaming = useRenaming(item, "contents");
  const key = useItemTrashKeys(item, "contents", useRenameGestures(item, "contents").key);
  const focusRef = useFocusAfterRename(item.path, "contents");
  const selection = useSelection();
  return (
    <>
      <ItemContextMenu
        label={`Actions for ${item.name}`}
        onOpenInNewTab={openInNewTab}
        onOpenIn={openIn}
        link={() => publicLink(item)}
        item={item}
        place="contents"
      >
        <Link
          {...destination}
          {...handlers}
          {...key}
          onClick={(event) => {
            if (selection?.press(item, event)) {
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
            } else handlers.onClick(event);
          }}
          aria-description={selection?.has(item.path) ? SELECTED : undefined}
          ref={focusRef}
          data-entry-main=""
          hidden={renaming !== null}
          className={className}
        >
          {children}
        </Link>
      </ItemContextMenu>
      {renaming ? <RenameField renaming={renaming} className="font-medium" /> : null}
    </>
  );
}
