import { cn, Input, UiIcon, useOnScreenKeyboard } from "@nido/ui";
import { useEffect, useId, type KeyboardEvent } from "react";
import type { PickedPlace } from "@/api/readings";
import { LoadError } from "../LoadError";
import { PageSearchRows } from "../page/PageSearchRows";
import { SidebarRowsSkeleton } from "../SidebarRowsSkeleton";
import { useWorkspace } from "../workspace-context";
import { FolderPicker } from "./FolderPicker";
import type { PlaceSearch } from "./use-place-search";

/** On phones, the list fills the remaining space in the dialog. */
const FILLS_PHONE = "max-sm:h-auto max-sm:min-h-32 max-sm:flex-1";

/**
 * Typing replaces the folder tree with matching destinations and their parent folders. Click a
 * result or use the arrow keys to select it.
 */
export function PlacePicker({
  search,
  selected,
  onSelect,
  canPick,
  blocksOf,
  labelledBy,
}: {
  search: PlaceSearch;
  /** The selected place's path relative to the Nest root, or null for none. */
  selected: string | null;
  onSelect(place: PickedPlace): void;
  /** Whether the place at `path` can be picked. */
  canPick(path: string): boolean;
  /** Path of the page whose blocks move, for a tree with every page (`FolderPicker`). */
  blocksOf?: string;
  labelledBy: string;
}) {
  const { nest } = useWorkspace();
  const keyboard = useOnScreenKeyboard();
  const listId = useId();
  const rowId = (index: number) => `${listId}-${index}`;
  const { searching, found, error, row } = search;
  const places = found?.places ?? [];
  const active = searching && row >= 0 ? rowId(row) : undefined;

  // Keep the selected row in view when navigating with the arrow keys.
  useEffect(() => {
    if (active !== undefined) document.getElementById(active)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && searching && places.length > 0) {
      event.preventDefault();
      const next =
        event.key === "ArrowDown"
          ? places[(row + 1) % places.length]
          : places.at(Math.max(row, 0) - 1);
      if (next !== undefined) search.choose(next);
    }
  };

  return (
    <div className="flex flex-col gap-3 max-sm:min-h-0 max-sm:flex-1">
      <div className="relative">
        <UiIcon
          icon="ui.search"
          size={16}
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
        />
        <Input
          value={search.query}
          onChange={(event) => search.onQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search pages and folders"
          aria-label="Search pages and folders"
          aria-controls={active === undefined ? undefined : listId}
          aria-activedescendant={active}
          autoComplete="off"
          spellCheck={false}
          className="pl-9"
        />
      </div>
      {searching ? (
        <div
          className={cn(
            "border-divider rounded-inset h-64 overflow-y-auto border-(length:--inset-border-width) p-(--inset-padding)",
            FILLS_PHONE,
          )}
        >
          {error ? (
            <LoadError subject="Search results" error={error} onRetry={search.retry} />
          ) : found === null ? (
            <SidebarRowsSkeleton label="Searching" />
          ) : places.length === 0 ? (
            <p role="status" className="text-menu text-muted-foreground px-2 py-1.5">
              No matches
            </p>
          ) : (
            <div id={listId} role="listbox" aria-labelledby={labelledBy}>
              <PageSearchRows
                pages={places}
                nestName={nest.displayName}
                active={row}
                rowId={rowId}
                phone={keyboard}
                onPick={search.choose}
              />
            </div>
          )}
          {found?.truncated && !error ? (
            <p className="text-sub text-muted-foreground px-2 py-2">
              Showing the first 200 matches
            </p>
          ) : null}
        </div>
      ) : (
        <FolderPicker
          selected={selected}
          onSelect={onSelect}
          canPick={canPick}
          blocksOf={blocksOf}
          labelledBy={labelledBy}
          className={FILLS_PHONE}
        />
      )}
    </div>
  );
}
