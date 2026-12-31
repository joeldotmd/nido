import { posix } from "node:path";
import { findFilesAction, runAction } from "@nido/core";
import { z } from "zod";
import { hiddenRules } from "./hidden.js";
import { PAGES_TIME_MS, PageSchema, pagesAt } from "./page-details.js";
import { missingRoot, toolError } from "./place.js";
import { folderToSearch, whereToLook } from "./roots.js";
import { defineTool, timeLeft } from "./tool.js";

const DEFAULT_MAX_RESULTS = 500;
const MAX_TIME_MS = 10_000;

const MatchSchema = z.object({
  relPath: z.string(),
  size: z.number().optional(),
  page: PageSchema.optional(),
});
const CUT_REASONS = { results: "max-results", entries: "max-entries", time: "time" } as const;

const OutputSchema = z.object({
  pattern: z.string(),
  matches: z.array(MatchSchema),
  count: z.number(),
  truncated: z.boolean(),
  truncatedReason: z.enum(CUT_REASONS).optional(),
  unreadableFolders: z.number().optional(),
  /** How many pages the tool listed as plain files because it ran out of time. */
  pagesNotLookedUp: z.number().optional(),
});

export const globTool = defineTool({
  name: "glob",
  description:
    "Find files whose paths match a pattern such as `**/*.md`. Give a root name or an absolute folder path. By default, the search skips dotfiles and files that Git ignores. If `truncated` is true, the list is incomplete.",
  input: z.strictObject({
    pattern: z.string(),
    ...whereToLook,
    exclude: z.array(z.string()).max(50).optional(),
    dot: z.boolean().optional(),
    caseSensitive: z.boolean().optional(),
    includeGitIgnored: z.boolean().optional(),
    maxResults: z.int().min(1).max(5_000).optional(),
  }),
  output: OutputSchema,
  run: async (input, context) => {
    const { pattern, exclude, dot, caseSensitive = true, includeGitIgnored } = input;
    const { maxResults = DEFAULT_MAX_RESULTS } = input;
    const until = performance.now() + MAX_TIME_MS;
    try {
      const place = await folderToSearch(input, context);
      const hidden = await hiddenRules(context, { dotfiles: dot, gitIgnored: includeGitIgnored });
      const { files, unreadableFolders, cutBy } = await runAction(
        findFilesAction,
        {
          path: place.path,
          pattern,
          exclude,
          caseSensitive,
          maxResults,
          maxTimeMs: timeLeft(until - PAGES_TIME_MS),
        },
        { folder: place.folder, hidden, signal: context.signal },
      );
      const { pages, notLookedUp } = await pagesAt(
        place,
        files.map(({ path }) => path),
        until,
      );
      const matches = files.map(({ path, size }) => {
        const match: z.output<typeof MatchSchema> = { relPath: posix.relative(place.path, path) };
        if (size !== null) match.size = size;
        const page = pages.get(path);
        if (page) match.page = page;
        return match;
      });
      const answer: z.output<typeof OutputSchema> = {
        pattern,
        matches,
        count: matches.length,
        truncated: cutBy !== null,
      };
      // The caller ignores the response after cancellation, so it doesn't need a reason.
      if (cutBy !== null && cutBy !== "signal") answer.truncatedReason = CUT_REASONS[cutBy];
      if (unreadableFolders > 0) answer.unreadableFolders = unreadableFolders;
      if (notLookedUp > 0) answer.pagesNotLookedUp = notLookedUp;
      return { answer };
    } catch (error) {
      throw toolError("find files", error, input.root === undefined ? undefined : missingRoot);
    }
  },
});
