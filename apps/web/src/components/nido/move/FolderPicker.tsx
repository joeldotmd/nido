import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "@nido/ui";
import { useEffect, useId, useRef, useState } from "react";
import { ItemIcon } from "../ItemIcon";
import { ancestorPaths, contentKind, hiddenReason } from "../item-labels";
import { SidebarEntry } from "../SidebarEntry";
import { SidebarItemLabel } from "../SidebarItemLabel";
import { ITEM_ROWS, SidebarRowsSkeleton, TREE_ROWS } from "../SidebarRowsSkeleton";
import { TreeStatusRow } from "../SidebarTree";
import { useSidebarRows, type SidebarRow } from "../use-sidebar-rows";
import { useWorkspace } from "../workspace-context";
import { useNavRowHeight } from "../use-nav-row-height";
import { NEST_TOP, pickedPlace, type PickedPlace } from "@/api/readings";

/** The Nest's top, then its folders a level below it. */
type PickerRow = { type: "top"; depth: 0 } | SidebarRow;

const rowKey = (row: PickerRow) =>
  row.type === "top" ? "." : row.type === "item" ? row.item.path : `${row.type}:${row.path}`;

/** `selected` and the folders above it: open to begin with, so it shows with what's inside. */
const openToShow = (selected: string) =>
  new Set(selected === "." ? [] : [...ancestorPaths(selected), selected]);

/** Whether the row at `index` is an open folder with no folders to show. */
const openAndEmpty = (rows: PickerRow[], index: number) => {
  const row = rows[index];
  const next = rows[index + 1];
  return row?.type === "item" && row.open && (next === undefined || next.depth <= row.depth);
};

/**
 * The Move dialog's Destination: the Nest's folders as a tree under the Nest's top, opened at
 * `selected`. Each folder's listing loads when it's opened. Once the picked folder first shows, it
 * scrolls into view, and takes focus only if the dialog itself still has it. With `blocksOf`, it
 * lists single-file pages too, and until a place is picked it opens at that page.
 */
export function FolderPicker({
  selected,
  onSelect,
  canPick = () => true,
  blocksOf,
  labelledBy,
  className,
}: {
  selected: string | null;
  /** Pass the selected place and the reading from its list. */
  onSelect(place: PickedPlace): void;
  /**
   * Whether the folder at `path` can be selected. Disabled folders appear dimmed and stay closed.
   */
  canPick?(path: string): boolean;
  /** Path of the page whose blocks move. It appears dimmed, but the pages in it can be picked. */
  blocksOf?: string;
  labelledBy: string;
  className?: string;
}) {
  const { nest } = useWorkspace();
  const [openPaths, setOpenPaths] = useState(() =>
    // A page picked for blocks can be one file, with nothing to open.
    blocksOf === undefined
      ? openToShow(selected ?? ".")
      : new Set(selected === "." ? [] : ancestorPaths(selected ?? blocksOf)),
  );
  const folders = useSidebarRows(nest.id, openPaths, {
    foldersOnly: true,
    singleFilePages: blocksOf !== undefined,
  });
  const rows: PickerRow[] = [
    { type: "top", depth: 0 },
    ...folders.map((row) => ({ ...row, depth: row.depth + 1 })),
  ];
  const scrollRef = useRef<HTMLDivElement>(null);
  // `--nav-row-height` in tokens.css, which the style template sets.
  const rowHeight = useNavRowHeight();
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  });
  // Another template draws every row at another height.
  useEffect(() => virtualizer.measure(), [virtualizer, rowHeight]);
  const setOpen = (path: string, open: boolean) =>
    setOpenPaths((current) => {
      const next = new Set(current);
      if (open) next.add(path);
      else next.delete(path);
      return next;
    });

  const shownFirst = selected ?? blocksOf ?? ".";
  const firstIndex = rows.findIndex(
    (row) =>
      (row.type === "top" && shownFirst === ".") ||
      (row.type === "item" && row.item.path === shownFirst),
  );
  const shown = useRef(false);
  const listId = useId();
  useEffect(() => {
    if (shown.current || firstIndex === -1) return;
    shown.current = true;
    virtualizer.scrollToIndex(firstIndex, { align: "center" });
    // Drawn once scrolled to; the dialog keeps focus on itself until then.
    requestAnimationFrame(() => {
      const list = document.getElementById(listId);
      const dialog = list?.closest("[role=dialog]");
      if (!dialog || document.activeElement !== dialog) return;
      list?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
    });
  }, [firstIndex, virtualizer, listId]);

  const [first] = folders;
  const loading = first?.type === "loading" && first.depth === 0;

  return (
    <div
      ref={scrollRef}
      className={cn(
        "border-divider rounded-inset h-64 overflow-y-auto border-(length:--inset-border-width) p-(--inset-padding)",
        className,
      )}
    >
      {loading ? (
        // The first row is the Nest's top, which has no arrow.
        <SidebarRowsSkeleton
          label="Loading folders"
          rows={[ITEM_ROWS[0]!, ...TREE_ROWS]}
          active={selected === "." ? 0 : null}
        />
      ) : (
        <div
          id={listId}
          role="list"
          aria-labelledby={labelledBy}
          className="relative"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const row = rows[virtualRow.index];
            if (!row) return null;
            return (
              <div
                key={rowKey(row)}
                role="listitem"
                aria-level={row.type === "top" ? 1 : row.depth + 1}
                data-hidden={
                  row.type === "item" && hiddenReason(row.item) !== null ? "" : undefined
                }
                className="absolute inset-x-0 top-0"
                style={{ height: rowHeight, transform: `translateY(${virtualRow.start}px)` }}
              >
                {row.type === "top" ? (
                  <SidebarEntry
                    depth={0}
                    label={nest.displayName}
                    icon={<ItemIcon kind="container" path="." ownIcon={nest.icon} />}
                    active={selected === "."}
                    aria-pressed={selected === "."}
                    onClick={() => onSelect(NEST_TOP)}
                  />
                ) : row.type === "item" ? (
                  <SidebarEntry
                    depth={row.depth}
                    label={<SidebarItemLabel item={row.item} />}
                    icon={
                      <ItemIcon
                        kind={contentKind(row.item)}
                        name={row.item.name}
                        layout={row.item.collectionLayout}
                        expanded={row.open && !openAndEmpty(rows, virtualRow.index)}
                        active={row.item.path === selected}
                      />
                    }
                    active={row.item.path === selected}
                    aria-pressed={row.item.path === selected}
                    disabled={!canPick(row.item.path)}
                    rowClassName={
                      canPick(row.item.path) ? undefined : "opacity-50 hover:bg-transparent"
                    }
                    onClick={() => onSelect(pickedPlace(row.item))}
                    expand={
                      // Opened, a folder with no folders inside has nothing to show or hide.
                      openAndEmpty(rows, virtualRow.index) ||
                      !row.item.canContain ||
                      (blocksOf === undefined && !canPick(row.item.path))
                        ? undefined
                        : {
                            open: row.open,
                            onOpenChange: (open) => setOpen(row.item.path, open),
                            // A fixed name; aria-expanded says whether it is open.
                            label: `${row.item.name} contents`,
                          }
                    }
                  />
                ) : (
                  <TreeStatusRow row={row} />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
