import { z } from "zod";
import type { FileSearchCut } from "../content/file-search.js";
import { findRegisteredNestAt } from "../content/catalog-home.js";
import { FOLDER_HIDDEN_RULES } from "../content/item-search.js";
import { RANKS, searchRanked, type RankedSearch } from "../content/ranked-search.js";
import { openWordIndexForSearch } from "../content/word-index/open.js";
import { repositoryIndexId, wordIndexPath } from "../content/word-index/place.js";
import type { ActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import { TextQueryError } from "./search-text-action.js";

const DEFAULT_MAX_RESULTS = 100;

/**
 * Outside a Nest, only repository roots under the Home's `repos` folder can have an index.
 * Search reads files directly if the index is missing or it can't read the Home's list of Nests.
 */
async function indexPathFor({
  homePath,
  nestRoot,
  folder,
}: Pick<ActionContext, "homePath" | "nestRoot" | "folder">): Promise<string | undefined> {
  if (homePath === undefined) return undefined;
  if (nestRoot === undefined) return wordIndexPath(homePath, await repositoryIndexId(folder));
  const nest = await findRegisteredNestAt(homePath, nestRoot).catch(() => null);
  return nest ? wordIndexPath(homePath, nest.id) : undefined;
}

/** Whether `searchAction` can use a word index in this context. */
export async function hasWordIndex(context: ActionContext): Promise<boolean> {
  const path = await indexPathFor(context);
  const index = path === undefined ? null : await openWordIndexForSearch(path);
  index?.close();
  return index !== null;
}

/** Searches the whole Nest, or the whole folder outside a Nest. */
export const searchAction = defineAction(
  actionFacts("search"),
  {
    input: z.strictObject({
      /** Words to find in any order, ignoring case and accents. */
      query: z.string(),
      maxResults: z.int().min(1).optional(),
      maxTimeMs: z.int().min(1).optional(),
    }),
    output: z.strictObject({
      items: z.array(
        z.strictObject({
          path: z.string(),
          filePath: z.string(),
          title: z.string().nullable(),
          rank: z.enum(RANKS),
          snippet: z.string(),
        }),
      ),
      count: z.number(),
      matchedWords: z.number(),
      words: z.number(),
      unreadableFolders: z.number(),
      unreadableFiles: z.number(),
      tooLargeFiles: z.number(),
      cutBy: z
        .enum(["signal", "time", "entries", "results"])
        .nullable() satisfies z.ZodType<FileSearchCut | null>,
    }) satisfies z.ZodType<RankedSearch>,
  },
  async ({ query, maxResults = DEFAULT_MAX_RESULTS, maxTimeMs }, context: ActionContext) => {
    const { folder, nestRoot, hidden = FOLDER_HIDDEN_RULES, signal } = context;
    const inNest = nestRoot !== undefined;
    const indexPath = await indexPathFor(context);
    const options = { inNest, indexPath, hidden, signal, maxResults, maxTimeMs };
    const search = await searchRanked(nestRoot ?? folder, query, options);
    if (!search) throw new TextQueryError("empty");
    return search;
  },
);
