import type { ItemSummary } from "@nido/core/content-contract";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useFolder } from "@/api/content-queries";
import { isAtOrInside, parentPath } from "@/lib/nest-path";
import { cn } from "@/lib/utils";
import type { DropSpot } from "./drag/drop-spot";
import { useListDrags } from "./drag/item-drags";
import { landedClass } from "./drag/landed-class";
import { ItemIcon } from "./ItemIcon";
import { ancestorPaths, contentKind, hiddenReason, itemTitle } from "./item-labels";
import { MOST_ROWS, rememberedRows, useRememberRows, type RowShape } from "./list-shapes";
import { isOldRecordsError, LoadError } from "./LoadError";
import { NewItemFieldContext } from "./new-item/new-item-field";
import { ItemSidebarEntry } from "./ItemSidebarEntry";
import { RowButtons, useRowButtonsShown } from "./row-buttons/RowButtons";
import { SidebarItemLabel } from "./SidebarItemLabel";
import { SidebarRowsSkeleton, TREE_ROWS } from "./SidebarRowsSkeleton";
import {
  ItemSelectionContext,
  selectedRowClass,
  stopTextSelection,
  useItemSelection,
} from "./several/item-selection";
import { SelectionLine } from "./several/SelectionLine";
import { holdsItems } from "./upload/picked-files";
import { EmptySpaceMenu } from "./upload/UploadMenus";
import { useUploadDrop } from "./upload/use-upload-drop";
import { useShowHidden } from "./use-show-hidden";
import { useSidebarRows, type SidebarRow } from "./use-sidebar-rows";
import { useWorkspace } from "./workspace-context";
import { useNavRowHeight } from "./use-nav-row-height";

// Placeholder rows line up with the names of `SidebarEntry` rows: the start padding, the arrow's
// box, then one indent per level.
const indent = (depth: number) => ({
  paddingLeft: `calc(var(--tree-row-padding-start) + var(--tree-arrow-box) + var(--tree-indent) * ${depth})`,
});

/** A row of the tree: an item, a status, or the name field of a new item in the folder at `path`. */
type TreeRowData = SidebarRow | { type: "new"; path: string; depth: number };

/**
 * The Explorer: the Nest's folders as a tree, each folder's listing loading when it's opened. Only
 * the rows on screen are drawn. A new item's name field shows first among its folder's items, in
 * place of "Nothing inside", and opens that folder and the folders above it. Right-clicking its
 * empty space offers Upload into the Nest's top. Files dragged in from the system upload into the
 * folder under the pointer, a file's folder, or, below the rows, the Nest's top; that folder and
 * the rows inside it are highlighted, and a closed folder opens once the pointer stays on it a
 * moment. Items dragged with a mouse or pen use the same drop targets as files dragged from the
 * computer. The dragged row and its visible descendants fade until the drag ends. On a computer
 * each row has its buttons (`RowButtons`): "+" on a folder or a Nido Page, whose items open the
 * row, and "⋯". `useItemSelection` tracks selected items. The count appears above the tree. With
 * `pagesOnly` it is the Pages sidebar: only the Nido Pages and the folders with one somewhere
 * below, and no right-click menu on its empty space.
 */
export function SidebarTree({
  openPaths,
  onFolderOpenChange,
  activePath,
  selectedPaths = NO_PATHS,
  tintOpenItem = false,
  onSelectedShown,
  pagesOnly = false,
}: {
  openPaths: Set<string>;
  onFolderOpenChange(path: string, open: boolean): void;
  /** The shown item's path, marked in the tree. */
  activePath: string | null;
  /** Items just uploaded, tinted a moment and not opened. The first scrolls into view. */
  selectedPaths?: ReadonlySet<string>;
  /** Include the open item when highlighting a drop. */
  tintOpenItem?: boolean;
  /** Called once the first of `selectedPaths` is in the tree, scrolled into view. */
  onSelectedShown?(): void;
  /** Lists only the Nido Pages and the folders with one somewhere below: the Pages sidebar. */
  pagesOnly?: boolean;
}) {
  const { nest } = useWorkspace();
  const listed = useSidebarRows(nest.id, openPaths, { pagesOnly });
  const newItem = useContext(NewItemFieldContext);
  const newFolder = newItem?.folder ?? null;
  const newOpening = newItem?.opening ?? null;
  // The field's folder and those above it open once for each opening of the field.
  const [opened, setOpened] = useState<number | null>(null);
  const newChain = useMemo(
    () => (newFolder === null || newFolder === "." ? [] : [...ancestorPaths(newFolder), newFolder]),
    [newFolder],
  );
  useEffect(() => {
    if (newOpening === null || newOpening === opened) return;
    setOpened(newOpening);
    for (const path of newChain) if (!openPaths.has(path)) onFolderOpenChange(path, true);
  }, [newOpening, opened, newChain, openPaths, onFolderOpenChange]);
  // The field's row goes first in its folder, once the folder shows open.
  const folderRow =
    newFolder === null || newFolder === "."
      ? -1
      : listed.findIndex((row) => row.type === "item" && row.item.path === newFolder && row.open);
  const newAt = newFolder === "." ? 0 : folderRow < 0 ? -1 : folderRow + 1;
  const rows: TreeRowData[] =
    newFolder === null || newAt < 0
      ? listed
      : [
          ...listed.slice(0, newAt),
          { type: "new", path: newFolder, depth: (listed[folderRow]?.depth ?? -1) + 1 },
          ...listed.slice(newAt).filter((row) => !(row.type === "empty" && row.path === newFolder)),
        ];
  // Once opened, a folder of the chain closed meanwhile closes the field. A folder that still isn't
  // in the tree once every listing has loaded, such as one inside a hidden folder, never will be.
  const placed = newOpening !== null && newOpening === opened;
  const folderClosed = placed && newChain.some((path) => !openPaths.has(path));
  const notInTree =
    placed && !folderClosed && newAt < 0 && !listed.some((row) => row.type === "loading");
  useEffect(() => {
    if (folderClosed) newItem?.onFolderClosed();
    else if (notInTree) newItem?.onNotInTree();
  }, [folderClosed, notInTree, newItem]);
  const [showHidden] = useShowHidden();
  const rowButtons = useRowButtonsShown();
  // The Nest's top, from the listing the tree's first level already reads.
  const top = useFolder(nest.id, ".", { showHidden, pagesOnly }).data?.parent ?? null;
  const scrollRef = useRef<HTMLElement>(null);
  const [element, setElement] = useState<HTMLElement | null>(null);
  const listRef = useCallback((next: HTMLElement | null) => {
    scrollRef.current = next;
    setElement(next);
  }, []);
  // `--nav-row-height` in tokens.css, which the style template sets.
  const rowHeight = useNavRowHeight();
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    // The new item's field stays drawn out of view, so it keeps what's typed and its focus.
    rangeExtractor: (range) => withIndex(range, newAt),
  });
  // Another template draws every row at another height.
  useEffect(() => virtualizer.measure(), [virtualizer, rowHeight]);

  /** The item at `path` in the tree, or the Nest's top, when files can upload into it. */
  const folderAt = (path: string): ItemSummary | null => {
    if (path === ".") return top && holdsItems(top) ? top : null;
    for (const row of rows) {
      if (row.type === "item" && row.item.path === path) {
        return holdsItems(row.item) ? row.item : null;
      }
    }
    return null;
  };
  const rowAt = (element: Element): TreeRowData | undefined => {
    const rowElement = element.closest<HTMLElement>("[data-row-index]");
    return rowElement ? rows[Number(rowElement.dataset.rowIndex)] : undefined;
  };
  const spotAt = (element: Element): DropSpot | null => {
    const row = rowAt(element);
    const folder = !row
      ? folderAt(".")
      : row.type !== "item"
        ? folderAt(row.path)
        : holdsItems(row.item)
          ? row.item
          : folderAt(parentPath(row.item.path));
    if (!folder) return null;
    const opens = row?.type === "item" && row.item === folder && !row.open;
    return {
      folder,
      open: opens
        ? { path: folder.path, run: () => onFolderOpenChange(folder.path, true) }
        : undefined,
    };
  };
  const selection = useItemSelection(
    rows.flatMap((row) => (row.type === "item" ? [row.item] : [])),
  );
  const isSelected = (row: TreeRowData | undefined) =>
    row?.type === "item" && (selection?.has(row.item.path) ?? false);
  const list = pagesOnly ? "pages" : "explorer";
  const drop = useUploadDrop(spotAt, { list: scrollRef, size: rowHeight });
  const drags = useListDrags(list, element, {
    spotAt,
    itemAt: (element) => {
      const row = rowAt(element);
      return row?.type === "item" ? row.item : null;
    },
    selection,
    rowHeight,
  });
  const dropPath = drop.target?.path ?? drags.target?.path ?? null;
  // Highlight the destination folder and its visible contents together.
  const dropStart =
    dropPath === null || dropPath === "."
      ? -1
      : rows.findIndex((row) => row.type === "item" && row.item.path === dropPath);
  let dropEnd = dropStart;
  while (dropStart >= 0 && (rows[dropEnd + 1]?.depth ?? -1) > (rows[dropStart]?.depth ?? 0)) {
    dropEnd += 1;
  }

  // The first item selected, such as an upload's, scrolls into view once it's in the tree.
  const scrolledFor = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (selectedPaths.size === 0 || scrolledFor.current === selectedPaths) return;
    const index = rows.findIndex((row) => row.type === "item" && selectedPaths.has(row.item.path));
    if (index < 0) return;
    scrolledFor.current = selectedPaths;
    virtualizer.scrollToIndex(index, { align: "auto" });
    onSelectedShown?.();
  }, [rows, selectedPaths, virtualizer, onSelectedShown]);

  // The new item's field scrolls into view once it's in the tree.
  const scrolledToNew = useRef<string | null>(null);
  useEffect(() => {
    if (newFolder === null) scrolledToNew.current = null;
    if (newFolder === null || newAt < 0 || scrolledToNew.current === newFolder) return;
    scrolledToNew.current = newFolder;
    virtualizer.scrollToIndex(newAt, { align: "auto" });
  }, [newAt, newFolder, virtualizer]);

  const activeIndex = listed.findIndex(
    (row) => row.type === "item" && row.item.path === activePath,
  );
  useRememberRows(
    nest.id,
    list,
    // Keep the last saved layout while folders load or if any folder fails to load.
    listed.some((row) => row.type === "loading" || row.type === "error")
      ? null
      : listed.slice(0, MOST_ROWS).map((row) => rowShape(row, pagesOnly)),
    activePath === null || activeIndex < 0 ? null : { key: activePath, index: activeIndex },
  );

  const [first] = listed;
  if (first?.type === "loading" && first.depth === 0) {
    return (
      <SidebarRowsSkeleton
        label={pagesOnly ? "Loading pages" : "Loading folders"}
        {...rememberedRows(nest.id, list, activePath)}
        className="px-1.5"
      />
    );
  }
  // Show the full instructions in place of the tree. A single row would clip them.
  if (first?.type === "error" && first.depth === 0 && isOldRecordsError(first.error)) {
    return (
      <LoadError subject="Folder" error={first.error} onRetry={first.retry} className="px-3.5" />
    );
  }
  if (pagesOnly && first?.type === "empty" && first.depth === 0) {
    return <p className="text-navigation text-muted-foreground px-3.5">No pages yet</p>;
  }

  const tree = (
    <nav
      ref={listRef}
      className={cn(
        "min-h-0 flex-1 overflow-y-auto px-1.5 pb-3",
        dropPath === "." && "nido-drop-target rounded-navigation",
      )}
      aria-label={pagesOnly ? "Pages" : "Explorer"}
      onMouseDown={stopTextSelection}
      {...drop.handlers}
    >
      <div
        role="list"
        aria-label={pagesOnly ? "Pages" : "Folders"}
        className="relative"
        data-skipped-rows-height={virtualizer.getVirtualItems()[0]?.start || undefined}
        style={{ height: virtualizer.getTotalSize() }}
      >
        {dropStart >= 0 ? (
          <div
            aria-hidden="true"
            className="nido-drop-target rounded-navigation pointer-events-none absolute inset-x-0"
            style={{
              top: dropStart * rowHeight,
              height: (dropEnd - dropStart + 1) * rowHeight,
            }}
          />
        ) : null}
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          return (
            <div
              key={rowKey(row)}
              role="listitem"
              data-row-index={virtualRow.index}
              aria-level={row.depth + 1}
              aria-setsize={row.type === "item" ? row.setSize : undefined}
              aria-posinset={row.type === "item" ? row.position : undefined}
              data-hidden={row.type === "item" && hiddenReason(row.item) !== null ? "" : undefined}
              // Above the rows after it, so a refused name's reason under Rename's field shows.
              className={cn(
                "absolute inset-x-0 top-0 has-[[data-rename-field]]:z-10",
                drags.dragged.some((path) =>
                  isAtOrInside(row.type === "item" ? row.item.path : row.path, path),
                ) && "opacity-50",
              )}
              style={{ height: rowHeight, transform: `translateY(${virtualRow.start}px)` }}
            >
              <TreeRow
                row={row}
                place={pagesOnly ? "pages" : "explorer"}
                rowButtons={rowButtons}
                newEntry={newItem?.entry}
                active={row.type === "item" && row.item.path === activePath}
                justAdded={row.type === "item" && selectedPaths.has(row.item.path)}
                selectedClass={
                  isSelected(row)
                    ? selectedRowClass(
                        isSelected(rows[virtualRow.index - 1]),
                        isSelected(rows[virtualRow.index + 1]),
                      )
                    : undefined
                }
                tintOpenItem={tintOpenItem}
                onFolderOpenChange={onFolderOpenChange}
              />
            </div>
          );
        })}
      </div>
    </nav>
  );
  return (
    <ItemSelectionContext value={selection}>
      <SelectionLine selection={selection} />
      {pagesOnly ? (
        tree
      ) : (
        // Right-click empty space in Explorer to upload to the top of the Nest or choose View
        // hidden files.
        <EmptySpaceMenu folder={top} label="Explorer">
          {tree}
        </EmptySpaceMenu>
      )}
    </ItemSelectionContext>
  );
}

const NO_PATHS: ReadonlySet<string> = new Set();

/** The rows `range` draws, with the row at `index` too, unless it's -1. */
export function withIndex(range: Range, index: number): number[] {
  const indexes = defaultRangeExtractor(range);
  if (index < 0 || indexes.includes(index)) return indexes;
  return [...indexes, index].sort((a, b) => a - b);
}

const rowKey = (row: TreeRowData) =>
  row.type === "item" ? row.item.path : `${row.type}:${row.path}`;

/** Keep the layout details that `SidebarRowsSkeleton` needs to draw this row on reload. */
function rowShape(row: SidebarRow, titles: boolean): RowShape {
  if (row.type !== "item") {
    return { depth: row.depth, arrow: null, icon: false, length: "Nothing inside".length };
  }
  return {
    depth: row.depth,
    arrow: row.item.canContain ? (row.open ? "open" : "closed") : null,
    icon: true,
    length: (titles ? itemTitle(row.item) : row.item.name).length,
  };
}

/** A tree row for an open folder whose listing is loading, failed, or is empty. */
export function TreeStatusRow({ row }: { row: Exclude<SidebarRow, { type: "item" }> }) {
  switch (row.type) {
    case "loading":
      return (
        <SidebarRowsSkeleton
          label="Loading folder"
          rows={[{ ...TREE_ROWS[0]!, depth: row.depth }]}
        />
      );
    case "empty":
      return (
        <p
          className="text-navigation text-muted-foreground flex h-full items-center"
          style={indent(row.depth)}
        >
          Nothing inside
        </p>
      );
    case "error":
      return (
        <div style={indent(row.depth)} className="h-full">
          <LoadError
            subject="Folder"
            error={row.error}
            onRetry={row.retry}
            className="h-full flex-nowrap"
          />
        </div>
      );
  }
}

function TreeRow({
  row,
  place,
  rowButtons,
  newEntry,
  active,
  justAdded,
  selectedClass,
  tintOpenItem,
  onFolderOpenChange,
}: {
  row: TreeRowData;
  place: "explorer" | "pages";
  /** Whether item rows have their buttons ("+" and "⋯"). */
  rowButtons: boolean;
  /** Draws the new item's field, for its row. */
  newEntry?: (depth: number) => ReactNode;
  active: boolean;
  /** Just uploaded: tinted a moment, as files dropped there would be, and not opened. */
  justAdded: boolean;
  /** The row's classes while it's selected. */
  selectedClass: string | undefined;
  tintOpenItem: boolean;
  onFolderOpenChange(path: string, open: boolean): void;
}) {
  switch (row.type) {
    case "new":
      return newEntry?.(row.depth) ?? null;
    case "loading":
    case "empty":
    case "error":
      return <TreeStatusRow row={row} />;
    case "item": {
      const { item } = row;
      // The Pages sidebar shows titles; the Explorer shows names.
      const titles = place === "pages";
      return (
        <ItemSidebarEntry
          item={item}
          place={place}
          titled={titles}
          depth={row.depth}
          label={<SidebarItemLabel item={item} title={titles} />}
          icon={
            <ItemIcon
              kind={contentKind(item)}
              name={item.name}
              layout={item.collectionLayout}
              expanded={row.open}
              active={active}
            />
          }
          active={active}
          rowClassName={
            selectedClass ?? (justAdded ? landedClass(active, tintOpenItem) : undefined)
          }
          aria-current={active ? "page" : undefined}
          action={
            rowButtons ? (
              <RowButtons
                item={item}
                list={place}
                onOpenRow={() => {
                  if (item.canContain && !row.open) onFolderOpenChange(item.path, true);
                }}
              />
            ) : undefined
          }
          expand={
            item.canContain
              ? {
                  open: row.open,
                  onOpenChange: (open) => onFolderOpenChange(item.path, open),
                  // A fixed name; aria-expanded says whether it is open.
                  label: `${titles ? itemTitle(item) : item.name} contents`,
                }
              : undefined
          }
        />
      );
    }
  }
}
