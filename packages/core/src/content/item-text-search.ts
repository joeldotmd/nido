import {
  findItemFiles,
  type ItemSearchOptions,
  type ItemSearchPlace,
  type ItemSearchQuery,
} from "./item-search.js";
import { pathPattern, type PatternProblem } from "./path-pattern.js";
import { stopAfter } from "./search-stop.js";
import {
  searchText,
  textQueryProblem,
  type FoundFile,
  type TextQuery,
  type TextQueryProblem,
  type TextSearchOptions,
  type TextSearchSummary,
} from "./text-search.js";

export type ItemTextSearchOptions = Omit<ItemSearchOptions, "limit" | "sortOrder"> &
  Omit<TextSearchOptions, "include" | "exclude" | "pathCaseSensitive">;

export type ItemTextSearch =
  /** Read `results` to the end or call `return()`, as with `searchText`. */
  | { status: "ready"; results: AsyncGenerator<FoundFile | TextSearchSummary, void> }
  | { status: "invalid-text"; problem: TextQueryProblem; detail?: string }
  | { status: "invalid-pattern"; problem: PatternProblem };

/**
 * Pass `null` for `items` to search all visible items. A page in folder form counts as one
 * item. Each page inside it must match the filter independently.
 */
export async function searchItemText(
  place: ItemSearchPlace,
  items: ItemSearchQuery | null,
  query: TextQuery,
  options: ItemTextSearchOptions = {},
): Promise<ItemTextSearch> {
  const invalid = textQueryProblem(query);
  if (invalid) return { status: "invalid-text", ...invalid };
  if (items && "pattern" in items) {
    const pattern = pathPattern(items.pattern, items);
    if (pattern.status === "invalid") return { ...pattern, status: "invalid-pattern" };
  }
  // Listing items and searching their text share one time limit.
  const stop = stopAfter(options);
  let results: AsyncGenerator<FoundFile | TextSearchSummary, void> | undefined;
  try {
    const listed = await stop.orStop(findItemFiles(stoppable(place, stop.signal), items, options));
    if (listed?.status === "invalid-pattern") return listed;
    const files = listed ?? { root: "", paths: [], unreadable: 0, stopped: "signal" as const };
    const search = searchText(files.root, { paths: files.paths }, query, {
      ...options,
      signal: stop.signal,
    });
    if (search.status !== "ready") return search;
    const canceled = "folder" in place ? place.signal : undefined;
    const reason = () => (canceled?.aborted ? "signal" : stop.reason());
    results = withWalk(search.results, files, { reason, clear: stop.clear });
    return { status: "ready", results };
  } finally {
    if (!results) stop.clear();
  }
}

function stoppable(place: ItemSearchPlace, signal: AbortSignal): ItemSearchPlace {
  if ("nest" in place) return place;
  return { ...place, signal: place.signal ? AbortSignal.any([place.signal, signal]) : signal };
}

/**
 * Only the folder scan knows which folders it couldn't read and why it stopped.
 * Cancellation and timeout share one signal, so `reason` tells the search which occurred.
 */
async function* withWalk(
  results: AsyncGenerator<FoundFile | TextSearchSummary, void>,
  { unreadable, stopped }: { unreadable: number; stopped: "signal" | "limit" | null },
  { reason, clear }: { reason: () => "signal" | "time"; clear: () => void },
): AsyncGenerator<FoundFile | TextSearchSummary, void> {
  try {
    for await (const result of results) {
      if (result.kind === "file") {
        yield result;
        continue;
      }
      // Clear the timer now. If the caller stops at the summary, `finally` may never run.
      clear();
      const cutBy = new Set(result.cutBy.map((cut) => (cut === "signal" ? reason() : cut)));
      if (stopped) cutBy.add(stopped === "limit" ? "entries" : reason());
      yield { ...result, unreadableFolders: unreadable, cutBy: [...cutBy] };
    }
  } finally {
    clear();
  }
}
