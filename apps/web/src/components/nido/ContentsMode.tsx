import type { ItemSummary } from "@nido/core/content-contract";
import { useRef, type RefObject } from "react";
import { useFolder } from "@/api/content-queries";
import { cn } from "@/lib/utils";
import { contentsPlaceholders } from "./contents-placeholders";
import { ContentsGrid, useContentsGridRowHeight, useGridColumns } from "./ContentsGrid";
import { ContentsHeader } from "./ContentsHeader";
import { ContentsTable, useContentsTableRowHeight } from "./ContentsTable";
import type { KnownItem } from "./known-item";
import { rememberedCount, useRememberCount } from "./list-shapes";
import { LoadError } from "./LoadError";
import { usePlaceholders } from "./page-loading";
import { rowsThatFit } from "./placeholder-shapes";
import { useTrashedPlace } from "./trash/trashed-place";
import { useShowHidden } from "./use-show-hidden";
import { holdsItems } from "./upload/picked-files";
import { UploadDropOverlay } from "./upload/UploadDropOverlay";
import { EmptySpaceMenu, FolderAddButton } from "./upload/UploadMenus";
import { useUploadDrop } from "./upload/use-upload-drop";
import { pageViewportClass } from "./viewport";
import type { LayoutMode } from "./workspace-types";
import { useWorkspace } from "./workspace-context";

/**
 * Show the folder’s items as cards or a table in Core’s order. Render only the rows visible in
 * `scrollRef`, the page’s scroll container. While the folder loads, use its listing in memory for
 * placeholders. Otherwise, use this tab’s last item count, capped at the number of items that fit
 * in the window. If the count is unknown, fill the window. Drop files on a folder card or row to
 * upload them there. Other drops upload to the current folder. Read trashed folders from trash and
 * show them in a read-only table. Rows don’t open, and the table has no menus, Add button, or drop
 * targets.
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
  const drop = useUploadDrop((element) => {
    if (trashed) return null;
    const card = element.closest<HTMLElement>("[data-drop-path]");
    const item = card ? items?.find((candidate) => candidate.path === card.dataset.dropPath) : null;
    if (item && holdsItems(item)) return { folder: item };
    return folder && holdsItems(folder) ? { folder } : null;
  });
  const dropPath = drop.target?.path ?? null;

  const view = (
    <div className={cn(pageViewportClass, "flex min-h-full flex-col")} {...drop.handlers}>
      <ContentsHeader title={title} titleLength={titleLength} top={top} />

      {listing.isError && !drawPlaceholders ? (
        <LoadError subject="Folder" error={listing.error} onRetry={() => void listing.refetch()} />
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
