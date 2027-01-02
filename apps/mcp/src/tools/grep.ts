import { posix } from "node:path";
import { runAction, searchTextAction, type TextSearchAnswer } from "@nido/core";
import { z } from "zod";
import { hiddenRules } from "./hidden.js";
import { PAGES_TIME_MS, PageSchema, pagesAt } from "./page-details.js";
import { missingRoot, toolError, PlaceError } from "./place.js";
import { folderToSearch, whereToLook } from "./roots.js";
import { defineTool, timeLeft } from "./tool.js";

const MAX_TIME_MS = 15_000;
const MAX_LINE_LENGTH = 400;
const MAX_NOT_SEARCHED = 20;

const LineSchema = z.object({ line: z.number(), text: z.string() });
const MatchSchema = LineSchema.extend({
  before: z.array(LineSchema).optional(),
  after: z.array(LineSchema).optional(),
});
const FileSchema = z.object({
  relPath: z.string(),
  page: PageSchema.optional(),
  matches: z.array(MatchSchema),
});

/** Report only one limit. Put the limits that omit the most results first. */
const CUT_REASONS = [
  ["time", "time"],
  ["entries", "max-entries"],
  ["files", "max-files"],
  ["matches", "max-matches"],
  ["expression", "slow-pattern"],
  ["matches-per-file", "max-matches-per-file"],
] as const;

const OutputSchema = z.object({
  pattern: z.string(),
  files: z.array(FileSchema),
  totalMatches: z.number(),
  truncated: z.boolean(),
  truncatedReason: z.enum(CUT_REASONS.map(([, reason]) => reason)).optional(),
  notSearched: z.array(z.object({ relPath: z.string(), reason: z.string() })).optional(),
  unreadableFolders: z.number().optional(),
  /** How many pages the tool listed as plain files because it ran out of time. */
  pagesNotLookedUp: z.number().optional(),
});

const LinesAroundSchema = z.int().min(0).max(10).optional();
const PatternsSchema = z.array(z.string()).max(50).optional();

/** Select context by line number because adjacent lines can also match. */
function matchesIn(
  lines: TextSearchAnswer["files"][number]["lines"],
  before: number,
  after: number,
): z.output<typeof MatchSchema>[] {
  const around = (from: number, to: number) =>
    lines
      .filter(({ line }) => line >= from && line <= to)
      .map(({ line, text }) => ({ line, text }));
  return lines.flatMap(({ line, text, matches }) => {
    if (matches === null) return [];
    const match: z.output<typeof MatchSchema> = { line, text };
    if (before > 0) match.before = around(line - before, line - 1);
    if (after > 0) match.after = around(line + 1, line + after);
    return [match];
  });
}

export const grepTool = defineTool({
  name: "grep",
  description:
    "Search files in one root or folder with a regular expression, or set `literal` to true to find exact text. By default, the search skips dotfiles and files that Git ignores. The results include matching lines and their numbers. Use `context` to include nearby lines. If `truncated` is true, the results are incomplete.",
  input: z.strictObject({
    pattern: z.string(),
    ...whereToLook,
    literal: z.boolean().optional(),
    caseSensitive: z.boolean().optional(),
    include: PatternsSchema,
    exclude: PatternsSchema,
    context: LinesAroundSchema,
    before: LinesAroundSchema,
    after: LinesAroundSchema,
    includeHidden: z.boolean().optional(),
    includeGitIgnored: z.boolean().optional(),
    maxMatches: z.int().min(1).max(2_000).optional(),
    maxMatchesPerFile: z.int().min(1).max(500).optional(),
    maxFiles: z.int().min(1).max(1_000).optional(),
  }),
  output: OutputSchema,
  run: async (input, context) => {
    const { pattern, literal = false, caseSensitive = true, include, exclude } = input;
    const { before = input.context ?? 0, after = input.context ?? 0 } = input;
    const { maxMatches = 200, maxMatchesPerFile = 20, maxFiles = 100 } = input;
    const until = performance.now() + MAX_TIME_MS;
    try {
      if (pattern === "") throw new PlaceError("`pattern` is empty. Give some text to search for");
      const place = await folderToSearch(input, context);
      const { files, summary } = await runAction(
        searchTextAction,
        {
          text: pattern,
          regex: !literal,
          caseSensitive,
          files: { folder: place.path, include, exclude },
          before,
          after,
          maxMatches,
          maxMatchesPerFile,
          maxFiles,
          maxTimeMs: timeLeft(until - PAGES_TIME_MS),
          maxLineLength: MAX_LINE_LENGTH,
        },
        {
          folder: place.folder,
          hidden: await hiddenRules(context, {
            dotfiles: input.includeHidden,
            gitIgnored: input.includeGitIgnored,
          }),
          signal: context.signal,
        },
      );
      const cutBy = new Set(summary.cutBy);
      if (cutBy.has("expression-unavailable")) {
        throw new PlaceError(
          "the regular expression couldn't run. Set `literal` to true to search for the exact text",
        );
      }
      const relPath = (path: string) => posix.relative(place.path, path);
      const { pages, notLookedUp } = await pagesAt(
        place,
        files.map(({ path }) => path),
        until,
      );
      const answer: z.output<typeof OutputSchema> = {
        pattern,
        files: files.map(({ path, lines }) => {
          const file: z.output<typeof FileSchema> = {
            relPath: relPath(path),
            matches: matchesIn(lines, before, after),
          };
          const page = pages.get(path);
          if (page) file.page = page;
          return file;
        }),
        totalMatches: summary.matches,
        truncated: cutBy.size > 0,
      };
      const reason = CUT_REASONS.find(([cut]) => cutBy.has(cut));
      if (reason) answer.truncatedReason = reason[1];
      const notSearched = [
        ...summary.tooLarge.map(({ path }) => ({
          relPath: relPath(path),
          reason:
            "Unable to search the file: it's larger than 2 MB. Use `read_file` to read the lines you need.",
        })),
        ...summary.unreadable.map(({ path, reason }) => ({
          relPath: relPath(path),
          reason: `Unable to search the file: ${reason}. Tell the user which path you couldn't read.`,
        })),
      ];
      if (notSearched.length > 0) answer.notSearched = notSearched.slice(0, MAX_NOT_SEARCHED);
      if (summary.unreadableFolders > 0) answer.unreadableFolders = summary.unreadableFolders;
      if (notLookedUp > 0) answer.pagesNotLookedUp = notLookedUp;
      return { answer };
    } catch (error) {
      throw toolError(
        "search the files",
        error,
        input.root === undefined ? undefined : missingRoot,
      );
    }
  },
});
