import { join } from "node:path";
import {
  hasWordIndex,
  RANKS,
  runAction,
  searchAction,
  TextQueryError,
  type RankedItem,
  type RankedSearch,
  type Root,
} from "@nido/core";
import { z } from "zod";
import { hiddenRules } from "./hidden.js";
import { foundPageAt, PAGES_TIME_MS, pagesAt, PageSchema } from "./page-details.js";
import { missingRoot, toolError } from "./place.js";
import { rootNamed, rootsIn } from "./roots.js";
import { defineTool, timeLeft, type ToolContext } from "./tool.js";

const MAX_RESULTS = 100;
const MAX_TIME_MS = 15_000;
/** How long unindexed searches can run after the last indexed search finishes. */
const WITHOUT_INDEX_MS = 2_000;

const ResultSchema = z.object({
  id: z.string(),
  kind: PageSchema.shape.kind.optional(),
  title: z.string(),
  root: z.string(),
  path: z.string(),
  snippet: z.string(),
});
const RootNamesSchema = z.object({
  nests: z.array(z.string()).optional(),
  repositories: z.array(z.string()).optional(),
  worktrees: z.array(z.string()).optional(),
});
const OutputSchema = z.object({
  results: z.array(ResultSchema),
  count: z.number(),
  searched: RootNamesSchema,
  notFinished: RootNamesSchema.optional(),
  hint: z.string().optional(),
  truncated: z.boolean(),
  truncatedReason: z.enum(["time", "max-entries", "max-results"]).optional(),
  unreadableFolders: z.number().optional(),
  unreadableFiles: z.number().optional(),
  tooLargeFiles: z.number().optional(),
  /** How many pages the tool listed as plain files because it ran out of time. */
  pagesNotLookedUp: z.number().optional(),
});

const KIND_NAMES = { nest: "nests", repository: "repositories", worktree: "worktrees" } as const;

function namesByKind(roots: readonly Root[]): z.output<typeof RootNamesSchema> {
  const names: z.output<typeof RootNamesSchema> = {};
  for (const { kind, name } of roots) (names[KIND_NAMES[kind]] ??= []).push(name);
  return names;
}

type FoundItem = { root: Root; item: RankedItem };

/** Keep each root's best matches first. Within each rank, take one result per root in turn. */
function mergeResults(places: readonly { root: Root; items: readonly RankedItem[] }[]) {
  const placed = places.flatMap(({ root, items }) => {
    const inRank = new Map<RankedItem["rank"], number>();
    return items.map((item) => {
      const position = inRank.get(item.rank) ?? 0;
      inRank.set(item.rank, position + 1);
      return { root, item, position };
    });
  });
  // The sort is stable, so roots keep their order when positions are equal.
  return placed.sort(
    (a, b) => RANKS.indexOf(a.item.rank) - RANKS.indexOf(b.item.rank) || a.position - b.position,
  );
}

async function resultsFor(
  found: readonly FoundItem[],
  until: number,
  context: ToolContext,
): Promise<{ results: z.output<typeof ResultSchema>[]; notLookedUp: number }> {
  let notLookedUp = 0;
  const pages = new Map<RankedItem, z.output<typeof PageSchema>>();
  for (const [root, inRoot] of Map.groupBy(found, ({ root }) => root)) {
    const place = { folder: root.path, path: ".", inNest: root.kind === "nest", isFolder: true };
    const inThisRoot = await pagesAt(
      place,
      inRoot.map(({ item }) => item.filePath),
      until,
    );
    notLookedUp += inThisRoot.notLookedUp;
    for (const { item } of inRoot) {
      const page = inThisRoot.pages.get(item.filePath);
      if (page) pages.set(item, page);
    }
  }
  // A copy keeps the original page's ID. Use paths to tell them apart.
  const withId = Map.groupBy(pages.values(), ({ id }) => id);
  // Keep the saved path while the page there still has this ID. Otherwise,
  // `fetch` could open a different copy for an earlier search result.
  const ownId = async (id: string, path: string) => {
    if (withId.get(id)?.length !== 1) return false;
    const saved = context.foundPages.get(id);
    if (saved !== undefined && saved !== path && (await foundPageAt(id, context))) return false;
    context.foundPages.set(id, path);
    return true;
  };
  const resultFor = async ({ root, item }: FoundItem) => {
    const page = pages.get(item);
    const isOwn = page?.id !== undefined && (await ownId(page.id, join(root.path, item.filePath)));
    const id = isOwn ? page.id : undefined;
    const result: z.output<typeof ResultSchema> = {
      id: id ?? `${root.name}:${item.path}`,
      title: page?.title ?? item.title ?? item.path,
      root: root.name,
      path: join(root.path, item.path),
      snippet: item.snippet,
    };
    if (page) result.kind = page.kind;
    return result;
  };
  return { results: await Promise.all(found.map(resultFor)), notLookedUp };
}

export const searchTool = defineTool({
  name: "search",
  description:
    "Find words in file names, page titles, and text across all Nests and code repositories. The search skips dotfiles and files that Git ignores. Set `root` to a name from `list_roots` to search just one place, including a worktree. The best matches come first. Each result includes an ID for `fetch` and a path for `read_file` or `read_files`.",
  input: z.strictObject({ query: z.string(), root: z.string().optional() }),
  output: OutputSchema,
  run: async ({ query, root: only }, context) => {
    const until = performance.now() + MAX_TIME_MS;
    try {
      const all = only === undefined ? await rootsIn(context) : [await rootNamed(only, context)];
      const kinds = only === undefined ? (["nest", "repository"] as const) : [all[0]?.kind];
      const roots = kinds.flatMap((kind) => all.filter((root) => root.kind === kind));
      const hidden = await hiddenRules(context);
      // If we can't find the Home, search reads files directly.
      const homePath = (await context.findHome().catch(() => null)) ?? undefined;

      const places = roots.map((root) => ({
        folder: root.path,
        homePath,
        nestRoot: root.kind === "nest" ? root.path : undefined,
        hidden,
      }));
      const indexed = await Promise.all(places.map((place) => hasWordIndex(place)));
      let indexedLeft = indexed.filter(Boolean).length;
      const stopOthers = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const searchIn = async (place: (typeof places)[number], index: number) => {
        const maxTimeMs = timeLeft(until - PAGES_TIME_MS);
        const { signal } = context;
        try {
          return await runAction(
            searchAction,
            { query, maxResults: MAX_RESULTS, maxTimeMs },
            {
              ...place,
              signal: indexed[index]
                ? signal
                : AbortSignal.any([stopOthers.signal, ...(signal ? [signal] : [])]),
            },
          );
        } catch (error) {
          // Keep searching other roots if one won't open. An invalid query fails everywhere.
          if (only !== undefined || error instanceof TextQueryError) throw error;
          return null;
        } finally {
          if (indexed[index] && --indexedLeft === 0) {
            timer = setTimeout(() => stopOthers.abort(), WITHOUT_INDEX_MS);
          }
        }
      };
      const searches = await Promise.all(places.map(searchIn)).finally(() => clearTimeout(timer));

      const answered: { root: Root; search: RankedSearch }[] = [];
      const finished: Root[] = [];
      const notFinished: Root[] = [];
      const cuts = new Set<RankedSearch["cutBy"]>();
      for (const [index, root] of roots.entries()) {
        const search = searches[index];
        if (search) {
          answered.push({ root, search });
          cuts.add(search.cutBy);
        }
        const isFinished = search?.cutBy === null || search?.cutBy === "results";
        (isFinished ? finished : notFinished).push(root);
      }

      // Only count results that match as many query words as the best match across all roots.
      const matchedWords = Math.max(0, ...answered.map(({ search }) => search.matchedWords));
      const best = answered.filter(({ search }) => search.matchedWords === matchedWords);
      const total = (searches: typeof answered, amount: (search: RankedSearch) => number) =>
        searches.reduce((sum, { search }) => sum + amount(search), 0);
      const count = total(best, (search) => search.count);
      const merged = mergeResults(best.map(({ root, search: { items } }) => ({ root, items })));
      const { results, notLookedUp } = await resultsFor(
        merged.slice(0, MAX_RESULTS),
        until,
        context,
      );
      const reason =
        cuts.has("time") || cuts.has("signal")
          ? "time"
          : cuts.has("entries")
            ? "max-entries"
            : count > results.length
              ? "max-results"
              : null;
      const answer: z.output<typeof OutputSchema> = {
        results,
        count,
        searched: namesByKind(finished),
        truncated: reason !== null,
      };
      if (reason) answer.truncatedReason = reason;
      if (notFinished.length > 0) {
        answer.notFinished = namesByKind(notFinished);
        if (only === undefined) {
          answer.hint =
            "To give each place in `notFinished` more time, search it again with its name as `root`.";
        }
      }
      for (const name of ["unreadableFolders", "unreadableFiles", "tooLargeFiles"] as const) {
        const amount = total(answered, (search) => search[name]);
        if (amount > 0) answer[name] = amount;
      }
      if (notLookedUp > 0) answer.pagesNotLookedUp = notLookedUp;
      return { answer };
    } catch (error) {
      throw toolError("search", error, missingRoot);
    }
  },
});
