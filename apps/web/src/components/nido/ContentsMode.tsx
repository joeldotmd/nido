import type { ItemSummary } from "@nido/core/content-contract";
import { useRef, type RefObject } from "react";
import { useFolder } from "@/api/content-queries";
import { cn } from "@/lib/utils";
import { contentsPlaceholders } from "./contents-placeholders";
import { ContentsGrid, useContentsGridRowHeight, useGridColumns } from "./ContentsGrid";
import { ContentsHeader } from "./ContentsHeader";
import { ContentsTable, useContentsTableRowHeight } from "./ContentsTable";
import type { KnownItem } from "./known-item";
import { LoadError } from "./LoadError";
import { usePlaceholders } from "./page-loading";
import { rowsThatFit } from "./placeholder-shapes";
import { useTrashedPlace } from "./trash/trashed-place";
import { useShowHidden } from "./use-show-hidden";
import { holdsItems } from "./upload/picked-files";
import { UploadDropOverlay } from "./upload/UploadDropOverlay";
import { EmptySpaceMenu, FolderAddButton } from "./upload/UploadMenus";
import { useUploadDrop } from "./upload/use-upload-drop";
import { viewportClass } from "./viewport";
import type { LayoutMode } from "./workspace-types";
import { useWorkspace } from "./workspace-context";

/**
 * A folder's items as cards or a table (`layout`), in Core's order. Only the rows on screen are
 * drawn, in `scrollRef`, the page's scrolling element. While the folder loads (`folder` null),
 * placeholders stand in for its items: as many as memory says it holds, else enough to fill the
 * window. Files dragged in upload into the folder card or row under the pointer, else into the
 * folder shown. A trashed folder is read from the trash and only shown: always a table, whose rows
 * open nothing, with no menus, Add or drops.
 */
export function ContentsMode({
  folder,
  title,
  titleLength,
  top,
  known = null,
  layout: chosenLayout,
  scrollRef,
  onShowDetails,
}: {
  folder: ItemSummary | null;
  title: string | null;
  titleLength: number;
  top: boolean;
  known?: KnownItem | null;
  layout: LayoutMode;
  scrollRef: RefObject<HTMLDivElement | null>;
  onShowDetails(item: ItemSummary): void;
}) {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const trashed = useTrashedPlace();
  // The +, where focus goes back after New folder or New file from the empty space's menu.
  const addButton = useRef<HTMLButtonElement | null>(null);
  // A trashed folder is always a table.
  const layout: LayoutMode = trashed ? "list" : chosenLayout;
  // The folder's path only: nothing loads before the folder does.
  const listing = useFolder(nest.id, folder?.path ?? "", {
    showHidden,
    enabled: folder !== null,
    entry: trashed?.entryId,
  });
  const columns = useGridColumns();
  const gridRowHeight = useContentsGridRowHeight();
  const tableRowHeight = useContentsTableRowHeight();
  const drawPlaceholders = usePlaceholders(listing.isPending);
  const placeholders = drawPlaceholders
    ? contentsPlaceholders(
        known?.children ?? null,
        known?.seed ?? "",
        layout === "grid" ? rowsThatFit(gridRowHeight) * columns : rowsThatFit(tableRowHeight),
      )
    : [];
  // Placeholders and items take turns in the same grid or table, so nothing is drawn anew.
  const items = drawPlaceholders || !listing.isSuccess ? null : listing.data.items;
  const drop = useUploadDrop((element) => {
    if (trashed) return null;
    const card = element.closest<HTMLElement>("[data-drop-path]");
    const item = card ? items?.find((candidate) => candidate.path === card.dataset.dropPath) : null;
    if (item && holdsItems(item)) return { folder: item };
    return folder && holdsItems(folder) ? { folder } : null;
  });
  const dropPath = drop.target?.path ?? null;

  const view = (
    <div className={cn(viewportClass, "flex min-h-full flex-col")} {...drop.handlers}>
      <ContentsHeader title={title} titleLength={titleLength} top={top} />

      {listing.isError && !drawPlaceholders ? (
        <LoadError subject="folder" error={listing.error} onRetry={() => void listing.refetch()} />
      ) : items?.length === 0 ? (
        <p className="text-ui-base text-muted-foreground py-10">Nothing inside</p>
      ) : layout === "list" ? (
        <ContentsTable
          items={items ?? undefined}
          placeholders={items ? undefined : placeholders}
          scrollRef={scrollRef}
          onShowDetails={onShowDetails}
          dropPath={dropPath}
          readOnly={trashed !== null}
        />
      ) : (
        <ContentsGrid
          items={items ?? undefined}
          placeholders={items ? undefined : placeholders}
          scrollRef={scrollRef}
          onShowDetails={onShowDetails}
          dropPath={dropPath}
        />
      )}
      <FolderAddButton folder={folder} buttonRef={addButton} />
      {drop.target ? (
        <UploadDropOverlay
          area={scrollRef.current}
          folderName={drop.target.path === "." ? nest.displayName : drop.target.name}
          highlight={drop.target.path === folder?.path}
        />
      ) : null}
    </div>
  );
  if (trashed) return view;
  return (
    // The view's empty space, down to the window's bottom, opens this right-click menu, and the +
    // sits at that bottom.
    <EmptySpaceMenu folder={folder} label="Contents" returnFocus={() => addButton.current}>
      {view}
    </EmptySpaceMenu>
  );
}
