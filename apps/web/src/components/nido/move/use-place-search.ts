import type { ItemSummary } from "@nido/core/content-contract";
import { useRef, useState } from "react";
import { useNameSearch } from "@/api/content-queries";
import { seenPath, type SeenPath } from "@/api/readings";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { useShowHidden } from "../use-show-hidden";
import { useWorkspace } from "../workspace-context";

/** Wait this many milliseconds after typing stops, as in the sidebar. */
const SEARCH_DELAY = 200;

/** Matching destinations and whether the API truncated the results. */
type PlacesFound = { places: readonly ItemSummary[]; truncated: boolean };

export type PlaceSearch = {
  /** What the search field holds. */
  query: string;
  onQuery(query: string): void;
  /** Show results instead of the tree when the query contains more than whitespace. */
  searching: boolean;
  /**
   * Keep the previous results visible while the next search runs. Null before the first response.
   */
  found: PlacesFound | null;
  /** Why the places couldn't be read, or null. */
  error: unknown;
  retry(): void;
  /** Index of the highlighted row in `found.places`, or -1 if none is highlighted. */
  row: number;
  choose(place: ItemSummary): void;
};

/**
 * Search folders and pages stored as folders by name. Default to the first match once the current
 * results arrive. Until then, don't use an old match as the default. Explicit choices update the
 * tree through `onChoose`. Clearing the search restores the tree selection.
 */
export function usePlaceSearch({
  moving,
  chosen,
  onChoose,
}: {
  /** Path of the item being moved. Search excludes this item and its contents. */
  moving: string;
  chosen: SeenPath;
  onChoose(place: SeenPath): void;
}): { search: PlaceSearch; picked: SeenPath | null } {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState<SeenPath | null>(null);
  const typed = query.trim();
  const name = useDebouncedValue(typed, SEARCH_DELAY);
  const results = useNameSearch(nest.id, name, {
    showHidden,
    canContain: true,
    outside: moving,
  });
  const last = useRef<PlacesFound | null>(null);

  const answered = typed !== "" && name === typed && !results.isPlaceholderData;
  let found: PlacesFound | null = null;
  if (answered && results.data !== undefined) {
    found = { places: results.data.items, truncated: results.data.truncated };
  }
  // Clearing the field also clears the results so they won't reappear on the next search.
  if (typed === "") last.current = null;
  else if (found !== null) last.current = found;
  const shown = found ?? last.current;

  const places = shown?.places ?? [];
  const row =
    choice === null
      ? Math.min(places.length, 1) - 1
      : places.findIndex((place) => place.path === choice.path);

  // Use a destination selected from the previous results only if it also appears in the new results.
  const highlighted = found?.places[row];
  const picked = highlighted === undefined ? null : seenPath(highlighted);

  return {
    search: {
      query,
      onQuery: (next) => {
        setQuery(next);
        setChoice(null);
      },
      searching: typed !== "",
      found: shown,
      error: answered ? results.error : null,
      retry: () => void results.refetch(),
      row,
      choose: (place) => {
        const at = seenPath(place);
        setChoice(at);
        onChoose(at);
      },
    },
    picked: typed === "" ? chosen : picked,
  };
}
