import type { ItemSummary } from "@nido/core/content-contract";
import { cn } from "@/lib/utils";
import type { RefObject } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@nido/ui";
import type { ContentsPlaceholder } from "./contents-placeholders";
import { ItemIcon } from "./ItemIcon";
import { ItemIconSkeleton } from "./ItemIconSkeleton";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { ItemLink } from "./ItemLink";
import { useItemPublicLink } from "./open-item";
import {
  contentKind,
  formatItemDate,
  formatItemSize,
  hiddenReason,
  itemTitle,
  itemTypeLabel,
} from "./item-labels";
import { TextSkeleton } from "./TextSkeleton";
import { useSelection } from "./several/item-selection";
import { useMediaQuery } from "./use-media-query";
import { useCssPixels } from "./use-css-pixels";
import { usePageVirtualizer } from "./use-page-virtualizer";

/**
 * A row's height in pixels: `--contents-row-height` in tokens.css. It follows the style template and
 * Appearance → Size. 48 is Luma's at Normal.
 */
export function useContentsTableRowHeight(): number {
  return useCssPixels("var(--contents-row-height)", 48);
}

/**
 * The table's header row: Name, the dates, Size, Type when `showType`, and the actions. A
 * `readOnly` table has no Date created and no actions.
 */
export function ContentsTableHeader({
  showType = true,
  readOnly = false,
}: {
  showType?: boolean;
  readOnly?: boolean;
}) {
  return (
    <TableHeader>
      <TableRow className="hover:bg-transparent">
        <TableHead
          data-nido-part="list-head"
          className="w-[38%] min-w-[300px] pl-(--contents-row-padding-start)"
        >
          Name
        </TableHead>
        <TableHead className="w-44 min-w-44">Date modified</TableHead>
        {readOnly ? null : <TableHead className="w-44 min-w-44">Date created</TableHead>}
        <TableHead className="w-28 min-w-28">Size</TableHead>
        {showType ? <TableHead className="w-40 min-w-40">Type</TableHead> : null}
        {readOnly ? null : <TableHead className="w-10" aria-label="Actions" />}
      </TableRow>
    </TableHeader>
  );
}

// About as long as each column's text: "Jan 1, 2026" and "2.8 kB", and a type such as "Folder".
const DATE_LENGTH = 12;
const SIZE_LENGTH = 8;
const TYPE_LENGTH = 8;

/** A row of a folder's contents still loading, with the real row's layout and classes. */
function PlaceholderRow({
  placeholder,
  showType,
  readOnly,
}: {
  placeholder: ContentsPlaceholder;
  showType: boolean;
  readOnly: boolean;
}) {
  return (
    <TableRow className="relative h-(--contents-row-height) hover:bg-transparent">
      <TableCell className="pl-(--contents-row-padding-start)">
        <div className="flex min-w-0 items-center gap-(--contents-row-gap)">
          <ItemIconSkeleton
            kind={placeholder.kind}
            name={placeholder.name}
            layout={placeholder.layout}
          />
          {/* Transparent, so the ellipsis of a name cut short is too. */}
          <span className="truncate font-medium text-transparent">
            <TextSkeleton length={placeholder.nameLength} />
          </span>
        </div>
      </TableCell>
      {[
        DATE_LENGTH,
        ...(readOnly ? [] : [DATE_LENGTH]),
        SIZE_LENGTH,
        ...(showType ? [TYPE_LENGTH] : []),
      ].map((length, index) => (
        <TableCell key={index} className="text-ui-base text-muted-foreground">
          <TextSkeleton length={length} />
        </TableCell>
      ))}
      {readOnly ? null : (
        <TableCell className="relative pr-(--contents-row-padding-end)" inert>
          <ItemActionsMenu label="More actions" onShowDetails={() => undefined} />
        </TableCell>
      )}
    </TableRow>
  );
}

/** Phones, below the `sm` breakpoint, list a read-only folder's items with one line under each. */
const PHONE = "(max-width: 639px)";

/** A read-only folder's items on a phone: each name, with its size and date modified under it. */
function ReadOnlyPhoneList({ items }: { items: ItemSummary[] }) {
  return (
    <ul className="border-border border-t">
      {items.map((item) => (
        <li
          key={item.path}
          className="border-border flex items-center gap-(--contents-row-gap) border-b py-2.5"
        >
          <ItemIcon kind={contentKind(item)} name={item.name} layout={item.collectionLayout} />
          <div className="min-w-0">
            <p className="truncate font-medium">{item.name}</p>
            <p className="text-ui-sm text-muted-foreground truncate">
              {[
                item.size === null ? null : formatItemSize(item.size),
                formatItemDate(item.modifiedAt),
              ]
                .filter((part) => part !== null)
                .join(" · ")}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

const NO_PATHS: readonly string[] = [];

/**
 * Items as table rows. Only the rows on screen are drawn. While the items load, `placeholders` take
 * their place: rows of the same size, not usable yet. A `readOnly` table, as a trashed folder's,
 * has rows that open nothing and no menus; on a phone, once its items are in, it's a list of names,
 * each with its size and date. With `titles`, as in the Pages and Projects views, a Nido Page shows
 * its title in place of its name.
 */
export function ContentsTable({
  items = [],
  placeholders,
  scrollRef,
  onShowDetails,
  showType = true,
  dropPath = null,
  draggedPaths = NO_PATHS,
  readOnly = false,
  titles = false,
}: {
  items?: ItemSummary[];
  placeholders?: ContentsPlaceholder[];
  scrollRef: RefObject<HTMLElement | null>;
  onShowDetails(item: ItemSummary): void;
  showType?: boolean;
  /** Highlight the folder’s row if a drop would move or upload items into it. */
  dropPath?: string | null;
  /** Fade the rows for the items being dragged. */
  draggedPaths?: readonly string[];
  readOnly?: boolean;
  titles?: boolean;
}) {
  const publicLink = useItemPublicLink();
  const selection = useSelection();
  const rowHeight = useContentsTableRowHeight();
  const { listRef, rows, paddingTop, paddingBottom } = usePageVirtualizer<HTMLTableSectionElement>({
    count: (placeholders ?? items).length,
    rowHeight,
    scrollRef,
  });
  const columns = (showType ? 6 : 5) - (readOnly ? 2 : 0);
  const phone = useMediaQuery(PHONE);
  if (readOnly && phone && !placeholders) return <ReadOnlyPhoneList items={items} />;

  return (
    <Table className={cn("text-contents", readOnly ? "min-w-[640px]" : "min-w-[940px]")}>
      <ContentsTableHeader showType={showType} readOnly={readOnly} />
      <TableBody ref={listRef} data-skipped-rows-height={paddingTop || undefined}>
        {paddingTop > 0 ? (
          <tr aria-hidden="true" style={{ height: paddingTop }}>
            <td colSpan={columns} />
          </tr>
        ) : null}
        {rows.map((row) => {
          const placeholder = placeholders?.[row.index];
          if (placeholder) {
            return (
              <PlaceholderRow
                key={row.index}
                placeholder={placeholder}
                showType={showType}
                readOnly={readOnly}
              />
            );
          }
          const item = items[row.index];
          if (!item) return null;
          const shown = titles ? itemTitle(item) : item.name;
          return (
            <TableRow
              key={item.path}
              data-hidden={hiddenReason(item) === null ? undefined : ""}
              data-drop-path={item.path}
              className={cn(
                "nido-rename-row relative h-(--contents-row-height)",
                item.path === dropPath
                  ? "nido-drop-target"
                  : selection?.has(item.path) && "nido-selected",
                draggedPaths.includes(item.path) && "opacity-50",
              )}
            >
              <TableCell data-nido-part="list-cell" className="pl-(--contents-row-padding-start)">
                <div className="flex min-w-0 items-center gap-(--contents-row-gap)">
                  <ItemIcon
                    kind={contentKind(item)}
                    name={item.name}
                    layout={item.collectionLayout}
                  />
                  {readOnly ? (
                    <span className="truncate font-medium">{shown}</span>
                  ) : (
                    // The link covers the row, so the whole row opens the item.
                    <ItemLink
                      item={item}
                      className="truncate font-medium outline-none after:absolute after:inset-0 focus-visible:underline"
                    >
                      {shown}
                    </ItemLink>
                  )}
                </div>
              </TableCell>
              <TableCell className="text-ui-base text-muted-foreground">
                {formatItemDate(item.modifiedAt)}
              </TableCell>
              {readOnly ? null : (
                <TableCell className="text-ui-base text-muted-foreground">
                  {item.createdAt === null ? "—" : formatItemDate(item.createdAt)}
                </TableCell>
              )}
              <TableCell className="text-ui-base text-muted-foreground">
                {formatItemSize(item.size)}
              </TableCell>
              {showType ? (
                <TableCell className="text-ui-base text-muted-foreground">
                  {itemTypeLabel(item)}
                </TableCell>
              ) : null}
              {readOnly ? null : (
                <TableCell className="relative pr-(--contents-row-padding-end)">
                  <ItemActionsMenu
                    label={`More actions for ${shown}`}
                    onShowDetails={() => onShowDetails(item)}
                    item={item}
                    renamePlace="contents"
                    barActions
                    link={() => publicLink(item)}
                  />
                </TableCell>
              )}
            </TableRow>
          );
        })}
        {paddingBottom > 0 ? (
          <tr aria-hidden="true" style={{ height: paddingBottom }}>
            <td colSpan={columns} />
          </tr>
        ) : null}
      </TableBody>
    </Table>
  );
}
