import type { ItemSummary } from "@nido/core/content-contract";
import { cn } from "@/lib/utils";
import { useSyncExternalStore, type RefObject } from "react";
import type { ContentsPlaceholder } from "./contents-placeholders";
import { ItemIcon } from "./ItemIcon";
import { ItemIconSkeleton } from "./ItemIconSkeleton";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { ItemLink } from "./ItemLink";
import { useItemPublicLink } from "./open-item";
import { contentKind, formatItemDate, formatItemSize, hiddenReason } from "./item-labels";
import { TextSkeleton } from "./TextSkeleton";
import { useSelection } from "./several/item-selection";
import { useCssPixels } from "./use-css-pixels";
import { usePageVirtualizer } from "./use-page-virtualizer";

/**
 * A grid row's height in pixels: a card's height (`--contents-card-height`) plus the row's `pb-4`,
 * which keeps its size. It follows the style template and Appearance → Size. 96 is Luma's at
 * Normal.
 */
export function useContentsGridRowHeight(): number {
  return useCssPixels("calc(var(--contents-card-height) + 1rem)", 96);
}

// The grid's columns follow Tailwind's `md` and `lg` widths, as its classes do.
const wide = "(min-width: 64rem)";
const medium = "(min-width: 48rem)";

function subscribeToWidth(listener: () => void) {
  const queries = [wide, medium].map((query) => window.matchMedia(query));
  for (const query of queries) query.addEventListener("change", listener);
  return () => {
    for (const query of queries) query.removeEventListener("change", listener);
  };
}

function gridColumns() {
  if (window.matchMedia(wide).matches) return 4;
  return window.matchMedia(medium).matches ? 3 : 2;
}

/** How many cards a row of the grid holds at the window's width. */
export const useGridColumns = () => useSyncExternalStore(subscribeToWidth, gridColumns);

/** A card's size and date, about as long as "2 bytes · Jan 1, 2026". */
const META_LENGTH = 21;

/** A card of a folder's contents still loading, with the real card's layout and classes. */
function PlaceholderCard({ placeholder }: { placeholder: ContentsPlaceholder }) {
  return (
    <div className="bg-subtle rounded-card relative h-(--contents-card-height) p-(--contents-card-padding)">
      <div className="flex h-(--contents-card-head-height) items-center gap-(--contents-card-gap) px-(--contents-card-text-inset)">
        <ItemIconSkeleton
          kind={placeholder.kind}
          name={placeholder.name}
          layout={placeholder.layout}
        />
        {/* Transparent, so the ellipsis of a name cut short is too. */}
        <span className="text-ui-base min-w-0 flex-1 truncate font-medium text-transparent">
          <TextSkeleton length={placeholder.nameLength} />
        </span>
        <span className="relative" inert>
          <ItemActionsMenu label="More actions" onShowDetails={() => undefined} />
        </span>
      </div>
      <p className="text-ui-sm truncate px-(--contents-card-text-inset) pt-(--contents-card-gap) text-transparent">
        <TextSkeleton length={META_LENGTH} />
      </p>
    </div>
  );
}

const NO_PATHS: readonly string[] = [];

/**
 * Items as cards, in Core's order. Only the rows of cards on screen are drawn. While the items
 * load, `placeholders` take their place: cards of the same size, not usable yet.
 */
export function ContentsGrid({
  items = [],
  placeholders,
  scrollRef,
  onShowDetails,
  dropPath = null,
  draggedPaths = NO_PATHS,
}: {
  items?: ItemSummary[];
  placeholders?: ContentsPlaceholder[];
  scrollRef: RefObject<HTMLElement | null>;
  onShowDetails(item: ItemSummary): void;
  /** Highlight the folder’s card if a drop would move or upload items into it. */
  dropPath?: string | null;
  /** Fade the cards for the items being dragged. */
  draggedPaths?: readonly string[];
}) {
  const columns = useGridColumns();
  const rowHeight = useContentsGridRowHeight();
  const publicLink = useItemPublicLink();
  const selection = useSelection();
  const { listRef, rows, paddingTop, paddingBottom } = usePageVirtualizer<HTMLDivElement>({
    count: Math.ceil((placeholders ?? items).length / columns),
    rowHeight,
    scrollRef,
  });

  return (
    <div
      ref={listRef}
      data-skipped-rows-height={paddingTop || undefined}
      style={{ paddingTop, paddingBottom }}
    >
      {rows.map((row) => (
        <div key={row.index} className="grid grid-cols-2 gap-4 pb-4 md:grid-cols-3 lg:grid-cols-4">
          {placeholders
            ? placeholders
                .slice(row.index * columns, (row.index + 1) * columns)
                .map((placeholder, index) => (
                  <PlaceholderCard key={index} placeholder={placeholder} />
                ))
            : items.slice(row.index * columns, (row.index + 1) * columns).map((item) => (
                <div
                  key={item.path}
                  data-hidden={hiddenReason(item) === null ? undefined : ""}
                  data-drop-path={item.path}
                  data-nido-part="contents-card"
                  className={cn(
                    "nido-rename-row rounded-card relative h-(--contents-card-height) p-(--contents-card-padding)",
                    item.path === dropPath
                      ? "nido-drop-target"
                      : selection?.has(item.path)
                        ? "nido-selected nido-selected-card"
                        : "bg-subtle hover:bg-accent",
                    draggedPaths.includes(item.path) && "opacity-50",
                  )}
                >
                  <div className="text-ui-base flex h-(--contents-card-head-height) items-center gap-(--contents-card-gap) px-(--contents-card-text-inset)">
                    <ItemIcon
                      kind={contentKind(item)}
                      name={item.name}
                      layout={item.collectionLayout}
                    />
                    {/* The link covers the card, so the whole card opens the item. */}
                    <ItemLink
                      item={item}
                      className="min-w-0 flex-1 truncate font-medium outline-none after:absolute after:inset-0 focus-visible:underline"
                    >
                      {item.name}
                    </ItemLink>
                    <span className="relative">
                      <ItemActionsMenu
                        label={`More actions for ${item.name}`}
                        onShowDetails={() => onShowDetails(item)}
                        item={item}
                        renamePlace="contents"
                        barActions
                        link={() => publicLink(item)}
                      />
                    </span>
                  </div>
                  <p className="text-ui-sm text-muted-foreground truncate px-(--contents-card-text-inset) pt-(--contents-card-gap)">
                    {item.size === null
                      ? formatItemDate(item.modifiedAt)
                      : `${formatItemSize(item.size)} · ${formatItemDate(item.modifiedAt)}`}
                  </p>
                </div>
              ))}
        </div>
      ))}
    </div>
  );
}
