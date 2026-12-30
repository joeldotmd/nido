import { ItemIconSkeleton } from "./ItemIconSkeleton";
import type { RowShape } from "./list-shapes";
import { rowsThatFit } from "./placeholder-shapes";
import { SidebarEntry } from "./SidebarEntry";
import { TextSkeleton } from "./TextSkeleton";
import { cn } from "@/lib/utils";
import { useNavRowHeight } from "./use-nav-row-height";

const LABEL_LENGTHS = [14, 18, 12, 16, 10, 14] as const;

const rowsOf = (shape: Omit<RowShape, "length">): RowShape[] =>
  LABEL_LENGTHS.map((length) => ({ ...shape, length }));

/** Default rows for Explorer and Pages include arrows and icons. */
export const TREE_ROWS = rowsOf({ depth: 0, arrow: "closed", icon: true });
/** Projects and search results start with icons and no arrows. */
export const ITEM_ROWS = rowsOf({ depth: 0, arrow: null, icon: true });
/** Chat titles need no space for an arrow or icon. */
export const TITLE_ROWS = rowsOf({ depth: 0, arrow: null, icon: false });

/**
 * Use `SidebarEntry` to match the loaded rows, including arrows and selection. Limit placeholders
 * to the window height. Only the loading status is available to screen readers.
 */
export function SidebarRowsSkeleton({
  label,
  rows = TREE_ROWS,
  active = null,
  second = false,
  end = false,
  className,
}: {
  label: string;
  rows?: readonly RowShape[];
  /** Index of the row to highlight, or `null` for no selection. */
  active?: number | null;
  /** Reserve a smaller line below each search result for its folder. */
  second?: boolean;
  /** Leave room at the end of each chat row for the time. */
  end?: boolean;
  className?: string;
}) {
  const fit = rowsThatFit(useNavRowHeight());
  return (
    // Clip the placeholders where the list would scroll so they don’t cover Trash.
    <div
      role="status"
      aria-label={label}
      aria-busy="true"
      className={cn("overflow-hidden", className)}
    >
      <div inert aria-hidden="true">
        {rows.slice(0, fit).map((row, index) => (
          <SidebarEntry
            key={index}
            depth={row.depth}
            active={index === active}
            // Transparent, so the ellipsis of a label cut short is too.
            className="text-transparent"
            icon={row.icon ? <ItemIconSkeleton kind={null} name={null} /> : undefined}
            label={
              second ? (
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">
                    <TextSkeleton length={row.length} />
                  </span>
                  <span className="text-ui-xs truncate">
                    <TextSkeleton length={row.length} />
                  </span>
                </span>
              ) : (
                <TextSkeleton length={row.length} />
              )
            }
            end={
              end ? (
                <span className="text-ui-xs">
                  <TextSkeleton length={3} />
                </span>
              ) : undefined
            }
            expand={
              row.arrow === null
                ? undefined
                : { open: row.arrow === "open", onOpenChange: () => undefined, label: "" }
            }
          />
        ))}
      </div>
    </div>
  );
}
