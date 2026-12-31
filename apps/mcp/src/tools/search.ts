import { join } from "node:path";
import {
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
import { PAGES_TIME_MS, pagesAt, PageSchema } from "./page-details.js";
import { errorMessage } from "./place.js";
import { rootNamed, rootsIn } from "./roots.js";
import { defineTool, type ToolContext } from "./tool.js";

const MAX_RESULTS = 100;
const MAX_TIME_MS = 15_000;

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
  { foundPages }: ToolContext,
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
  const results = found.map(({ root, item }) => {
    const page = pages.get(item);
    const id = page?.id !== undefined && withId.get(page.id)?.length === 1 ? page.id : null;
    if (id !== null) foundPages.set(id, join(root.path, item.filePath));
    return {
      id: id ?? `${root.name}:${item.path}`,
      ...(page && { kind: page.kind }),
      title: page?.title ?? item.title ?? item.path,
      root: root.name,
      path: join(root.path, item.path),
      snippet: item.snippet,
    };
  });
  return { results, notLookedUp };
}

export const searchTool = defineTool({
  name: "search",
  description:
    "Find pages and files by name, title or text. Returns the best matches first, each with an ID for fetch.",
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

      const answered: { root: Root; search: RankedSearch }[] = [];
      const finished: Root[] = [];
      const notFinished: Root[] = [];
      const cuts = new Set<RankedSearch["cutBy"]>();
      for (const root of roots) {
        const maxTimeMs = Math.floor(until - PAGES_TIME_MS - performance.now());
        if (maxTimeMs < 1) {
          cuts.add("time");
          notFinished.push(root);
          continue;
        }
        try {
          const search = await runAction(
            searchAction,
            { query, maxResults: MAX_RESULTS, maxTimeMs },
            {
              folder: root.path,
              homePath,
              nestRoot: root.kind === "nest" ? root.path : undefined,
              hidden,
              signal: context.signal,
            },
          );
          answered.push({ root, search });
          cuts.add(search.cutBy);
          const isFinished = search.cutBy === null || search.cutBy === "results";
          (isFinished ? finished : notFinished).push(root);
        } catch (error) {
          // Keep searching other roots if one won't open. An invalid query fails everywhere.
          if (only !== undefined || error instanceof TextQueryError) throw error;
          notFinished.push(root);
        }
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
      const reason = cuts.has("time")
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
      if (notFinished.length > 0) answer.notFinished = namesByKind(notFinished);
      for (const name of ["unreadableFolders", "unreadableFiles", "tooLargeFiles"] as const) {
        const amount = total(answered, (search) => search[name]);
        if (amount > 0) answer[name] = amount;
      }
      if (notLookedUp > 0) answer.pagesNotLookedUp = notLookedUp;
      return { answer };
    } catch (error) {
      throw new Error(errorMessage("search", error));
    }
  },
});
