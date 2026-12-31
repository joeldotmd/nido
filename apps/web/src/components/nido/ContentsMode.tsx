import type { ItemSummary } from "@nido/core/content-contract";
import { useRef, useState, type RefObject } from "react";
import { useFolder } from "@/api/content-queries";
import { cn } from "@/lib/utils";
import { contentsPlaceholders } from "./contents-placeholders";
import { ContentsGrid, useContentsGridRowHeight, useGridColumns } from "./ContentsGrid";
import { ContentsHeader } from "./ContentsHeader";
import { ContentsTable, useContentsTableRowHeight } from "./ContentsTable";
import { useListDrags } from "./drag/item-drags";
import type { KnownItem } from "./known-item";
import { rememberedCount, useRememberCount } from "./list-shapes";
import { LoadError } from "./LoadError";
import { usePlaceholders } from "./page-loading";
import { rowsThatFit } from "./placeholder-shapes";
import { useItemSelection } from "./several/item-selection";
import { SelectionArea } from "./several/SelectableItems";
import { useTrashedPlace } from "./trash/trashed-place";
import { useShowHidden } from "./use-show-hidden";
import { holdsItems } from "./upload/picked-files";
import { UploadDropOverlay } from "./upload/UploadDropOverlay";
import { EmptySpaceMenu, FolderAddButton } from "./upload/UploadMenus";
import { useUploadDrop } from "./upload/use-upload-drop";
import { pageViewportClass } from "./viewport";
import type { LayoutMode } from "./workspace-types";
import { useWorkspace } from "./workspace-context";

const NO_ITEMS: readonly ItemSummary[] = [];

/**
 * Show the folder’s items as cards or a table in Core’s order. Render only the rows visible in
 * `scrollRef`, the page’s scroll container. While the folder loads, use its listing in memory for
 * placeholders. Otherwise, use this tab’s last item count, capped at the number of items that fit
 * in the window. If the count is unknown, fill the window. Drag a selected card or row to move the
 * whole selection. Drag an unselected item to move it on its own. Drop an item from Contents or the
 * sidebar onto a folder to move it there. Drop it on a file or in empty space to move it into the
 * folder on screen. To copy with a mouse or pen, hold Alt (Option on a Mac) as you drop the item.
 * Files from the computer upload to the same destinations. Read trashed folders from the trash and
 * show their contents in a read-only table. Rows can’t open or be dragged. The table has no menus,
 * Add button, or drop targets.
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
  const seed = known?.seed ?? "";
  // A trashed folder has the same ID, but other items.
  const countKey = trashed ? "" : seed;
  useRememberCount(nest.id, countKey, listing.data?.items.length ?? null);
  const fit =
    layout === "grid" ? rowsThatFit(gridRowHeight) * columns : rowsThatFit(tableRowHeight);
  const placeholders = drawPlaceholders
    ? contentsPlaceholders(
        known?.children ?? null,
        seed,
        Math.min(rememberedCount(nest.id, countKey) ?? fit, fit),
      )
    : [];
  // Placeholders and items take turns in the same grid or table, so nothing is drawn anew.
  const items = drawPlaceholders || !listing.isSuccess ? null : listing.data.items;
  const itemAt = (element: Element) => {
    const card = element.closest<HTMLElement>("[data-drop-path]");
    return items?.find((candidate) => candidate.path === card?.dataset.dropPath) ?? null;
  };
  const spotAt = (element: Element) => {
    if (trashed) return null;
    const item = itemAt(element);
    if (item && holdsItems(item)) return { folder: item };
    return folder && holdsItems(folder) ? { folder } : null;
  };
  const drop = useUploadDrop(spotAt);
  const selection = useItemSelection(trashed || !items ? NO_ITEMS : items);
  const [area, setArea] = useState<HTMLElement | null>(null);
  // Start scrolling within one table row of the top or bottom, even in the grid. Using a card’s
  // height would leave little room to drag without scrolling.
  const drags = useListDrags("contents", trashed ? null : area, {
    spotAt,
    itemAt,
    selection,
    rowHeight: tableRowHeight,
    scrollRef,
  });
  const target = drop.target ?? drags.target;
  const dropPath = target?.path ?? null;

  const view = (
    <div
      ref={setArea}
      className={cn(pageViewportClass, "flex min-h-full flex-col")}
      {...drop.handlers}
    >
      <ContentsHeader title={title} titleLength={titleLength} top={top} />

      {listing.isError && !drawPlaceholders ? (
        <LoadError subject="Folder" error={listing.error} onRetry={() => void listing.refetch()} />
      ) : items?.length === 0 ? (
        <p className="text-ui-base text-muted-foreground py-10">Nothing inside</p>
      ) : (
        <SelectionArea selection={trashed || !items ? null : selection}>
          {layout === "list" ? (
            <ContentsTable
              items={items ?? undefined}
              placeholders={items ? undefined : placeholders}
              scrollRef={scrollRef}
              onShowDetails={onShowDetails}
              dropPath={dropPath}
              draggedPaths={drags.dragged}
              readOnly={trashed !== null}
            />
          ) : (
            <ContentsGrid
              items={items ?? undefined}
              placeholders={items ? undefined : placeholders}
              scrollRef={scrollRef}
              onShowDetails={onShowDetails}
              dropPath={dropPath}
              draggedPaths={drags.dragged}
            />
          )}
        </SelectionArea>
      )}
      <FolderAddButton folder={folder} buttonRef={addButton} />
      {target ? (
        <UploadDropOverlay
          area={scrollRef.current}
          folderName={target.path === "." ? nest.displayName : target.name}
          highlight={target.path === folder?.path}
          action={drop.target ? "upload" : drags.copy ? "copy" : "move"}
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
