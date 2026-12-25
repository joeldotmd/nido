import type { ReactNode } from "react";
import { cn } from "../cn";
import { UiIcon } from "../icons/UiIcon";

type ListHeaderProps = {
  /** The search box's placeholder and spoken name, such as "Search files". */
  filterLabel: string;
  /** What the filter box holds. */
  filter: string;
  onFilterChange(filter: string): void;
  /** Drawn to the right of the search box, on the same row: the list's "New" button. */
  children?: ReactNode;
  className?: string;
};

/**
 * The top of a list in the left panel: a search box that narrows the list, with the list's "New"
 * button to its right. Escape empties the box, and an empty box leaves Escape alone. On a phone the
 * box is a taller tap target.
 */
export function ListHeader({
  filterLabel,
  filter,
  onFilterChange,
  children,
  className,
}: ListHeaderProps) {
  return (
    <div
      className={cn("flex shrink-0 items-center gap-(--list-header-gap) px-1.5 pb-1", className)}
    >
      <label
        className={cn(
          "nido-motion-fast text-muted-foreground border-input bg-background/60 flex h-(--search-height) min-w-0 flex-1 items-center gap-(--search-gap) rounded-full border-(length:--control-border-width) px-(--search-padding-x) transition-[color,box-shadow] max-sm:h-(--search-height-phone)",
          "focus-within:border-ring focus-within:ring-ring focus-within:ring-(length:--focus-ring-width)",
        )}
      >
        <UiIcon icon="ui.list.filter" size={16} />
        <input
          type="text"
          value={filter}
          placeholder={filterLabel}
          aria-label={filterLabel}
          autoComplete="off"
          spellCheck={false}
          className="text-ui-sm text-foreground placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent outline-none"
          onChange={(event) => onFilterChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && filter !== "") {
              event.preventDefault();
              event.stopPropagation();
              onFilterChange("");
            }
          }}
        />
      </label>
      {children}
    </div>
  );
}
