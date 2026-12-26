import type { ItemSummary } from "@nido/core/content-contract";
import { useRouter } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@nido/ui";
import { itemLink } from "@/routes/item-address";
import { itemFullPath } from "./item-full-path";
import { openKeyboardMenuUnder } from "./ItemContextMenu";
import { useWorkspace } from "./workspace-context";

/**
 * Details' right-click menu on `children`: copies the item's ID, its path inside the Nest, its full
 * path on disk (`itemFullPath`), or its Nido link through `copy`. From the keyboard, the Menu key or Shift+F10 on a value opens it under that value. Left out
 * where the browser has no clipboard, so the browser's own menu shows.
 */
export function DetailsCopyMenu({
  item,
  name,
  copy,
  children,
}: {
  item: ItemSummary;
  /** The item's name as Details shows it, which names the menu. */
  name: string;
  copy(what: string, text: string): void;
  children: ReactElement;
}) {
  const { nest, nestParam } = useWorkspace();
  const router = useRouter();
  if (!("clipboard" in navigator)) return children;
  const { id, path } = item;
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) =>
          openKeyboardMenuUnder(
            event,
            event.target instanceof HTMLElement ? event.target : event.currentTarget,
          )
        }
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={`Copy from ${name}`}>
        {id === null ? null : (
          <ContextMenuItem onSelect={() => copy("ID", id)}>Copy ID</ContextMenuItem>
        )}
        {path === "." ? null : (
          <ContextMenuItem onSelect={() => copy("path", path)}>Copy path</ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => copy("full path", itemFullPath(nest.rootPath, path))}>
          Copy full path
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => {
            const link = router.buildLocation(itemLink(nestParam, item)).publicHref;
            copy("link", new URL(link, location.href).href);
          }}
        >
          Copy link
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
