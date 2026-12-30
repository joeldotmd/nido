import { findItemFiles, type ItemSearchOptions, type ItemSearchPlace } from "./item-search.js";
import type { ItemSearchQuery } from "./item-search.js";
import type { PatternProblem } from "./path-pattern.js";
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
  const files = await findItemFiles(place, items, options);
  if (files.status === "invalid-pattern") return files;
  const search = searchText(files.root, { paths: files.paths }, query, options);
  if (search.status !== "ready") return search;
  return { status: "ready", results: withWalk(search.results, files) };
}

/** Only the folder scan knows which folders it couldn't read and why it stopped. */
async function* withWalk(
  results: AsyncGenerator<FoundFile | TextSearchSummary, void>,
  { unreadable, stopped }: { unreadable: number; stopped: "signal" | "limit" | null },
): AsyncGenerator<FoundFile | TextSearchSummary, void> {
  for await (const result of results) {
    if (result.kind === "file") {
      yield result;
      continue;
    }
    const cutBy = new Set(result.cutBy);
    if (stopped) cutBy.add(stopped === "limit" ? "entries" : "signal");
    yield { ...result, unreadableFolders: unreadable, cutBy: [...cutBy] };
  }
}
