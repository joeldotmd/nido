import { z } from "zod";
import { findFiles, type FileSearchCut } from "../content/file-search.js";
import { FOLDER_HIDDEN_RULES } from "../content/item-search.js";
import { PathPatternError } from "../content/path-pattern.js";
import type { ActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";

const DEFAULT_MAX_RESULTS = 500;

export const findFilesAction = defineAction(
  actionFacts("find files"),
  {
    input: z.strictObject({
      /** Folder to search. */
      path: z.string(),
      /** Match paths relative to `path`. Name dotfiles to bypass `hideDotfiles`. */
      pattern: z.string(),
      exclude: z.array(z.string()).optional(),
      caseSensitive: z.boolean().optional(),
      maxResults: z.int().min(1).optional(),
      maxTimeMs: z.int().min(1).optional(),
    }),
    output: z.strictObject({
      files: z.array(z.strictObject({ path: z.string(), size: z.number().nullable() })),
      unreadableFolders: z.number(),
      cutBy: z
        .enum(["signal", "time", "entries", "results"])
        .nullable() satisfies z.ZodType<FileSearchCut | null>,
    }),
  },
  async (input, { folder, hidden = FOLDER_HIDDEN_RULES, signal }: ActionContext) => {
    const { path, pattern, exclude, caseSensitive = false, maxTimeMs } = input;
    const { maxResults = DEFAULT_MAX_RESULTS } = input;
    const search = await findFiles(
      folder,
      path,
      { pattern, exclude, caseSensitive },
      { hidden, signal, maxResults, maxTimeMs },
    );
    if (search.status === "invalid-pattern") {
      throw new PathPatternError(search.pattern, search.problem);
    }
    const { files, unreadableFolders, cutBy } = search;
    return { files, unreadableFolders, cutBy };
  },
);
