import { z } from "zod";
import { searchItemText } from "../content/item-text-search.js";
import type { FoundLine } from "../content/matching-lines.js";
import { DEFAULT_LIMIT } from "../content/name-search.js";
import { PathPatternError } from "../content/path-pattern.js";
import type {
  FoundFile,
  TextQueryProblem,
  TextSearchCut,
  TextSearchSummary,
} from "../content/text-search.js";
import type { ActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import { ItemTypesSchema } from "./entry-schemas.js";
import { nestLists } from "./nest-lists.js";

/** Clients use `problem` to explain why the query is invalid. */
export class TextQueryError extends Error {
  readonly code = "invalid-text";

  constructor(
    readonly problem: TextQueryProblem,
    /** Keep the regex engine's diagnostic for logs. */
    readonly detail?: string,
  ) {
    super(`Invalid text query: ${problem}.`);
    this.name = "TextQueryError";
  }
}

const atLeastOne = z.number().int().min(1);

const FoundLineSchema = z.strictObject({
  line: z.number(),
  text: z.string(),
  matches: z.array(z.strictObject({ start: z.number(), end: z.number() })).nullable(),
  offset: z.number(),
}) satisfies z.ZodType<FoundLine>;

const FoundFileSchema = z.strictObject({
  kind: z.literal("file"),
  path: z.string(),
  lines: z.array(FoundLineSchema),
  cut: z.boolean(),
}) satisfies z.ZodType<FoundFile>;

const TextSearchCutSchema = z.enum([
  "signal",
  "time",
  "matches",
  "matches-per-file",
  "files",
  "entries",
  "expression",
  "expression-unavailable",
]) satisfies z.ZodType<TextSearchCut>;

const TextSearchSummarySchema = z.strictObject({
  kind: z.literal("summary"),
  searchedFiles: z.number(),
  matchedFiles: z.number(),
  matches: z.number(),
  notTextFiles: z.number(),
  tooLarge: z.array(z.strictObject({ path: z.string(), size: z.number() })),
  unreadable: z.array(z.strictObject({ path: z.string(), reason: z.string() })),
  unreadableFolders: z.number(),
  cutBy: z.array(TextSearchCutSchema),
  detail: z.string().optional(),
}) satisfies z.ZodType<TextSearchSummary>;

export type TextSearchAnswer = { files: FoundFile[]; summary: TextSearchSummary };

export const searchTextAction = defineAction(
  actionFacts("search text"),
  {
    input: z
      .strictObject({
        text: z.string(),
        regex: z.boolean().optional(),
        caseSensitive: z.boolean().optional(),
        /** Match part of an item name, ignoring case and accents. */
        name: z.string().optional(),
        /** Match item paths regardless of the text query’s case setting. */
        pattern: z.string().optional(),
        types: ItemTypesSchema.optional(),
        /** Limit the total number of matching lines across all files. */
        maxMatches: atLeastOne.optional(),
        maxLineLength: atLeastOne.min(3).optional(),
      })
      .refine(({ name, pattern }) => name === undefined || pattern === undefined, {
        error: "Use at most one of `name` and `pattern`.",
      }),
    output: z.strictObject({
      files: z.array(FoundFileSchema),
      summary: TextSearchSummarySchema,
    }) satisfies z.ZodType<TextSearchAnswer>,
  },
  async (input, context: ActionContext) => {
    const { text, regex, caseSensitive, name, pattern, types } = input;
    const { maxMatches = DEFAULT_LIMIT, maxLineLength } = input;
    const { nestRoot, folder, hidden, onFoundFile, signal } = context;
    const items =
      pattern !== undefined
        ? { pattern, caseSensitive: false }
        : name !== undefined
          ? { name }
          : null;
    const lists = nestRoot === undefined ? { hidden } : await nestLists({ ...context, nestRoot });
    const search = await searchItemText(
      nestRoot === undefined ? { folder, signal } : { nest: nestRoot },
      items,
      { text, regex, caseSensitive },
      { ...lists, types, maxMatches, maxLineLength, signal },
    );
    if (search.status === "invalid-text") throw new TextQueryError(search.problem, search.detail);
    if (search.status === "invalid-pattern") {
      throw new PathPatternError(pattern ?? "", search.problem);
    }
    const files: FoundFile[] = [];
    for await (const result of search.results) {
      if (result.kind === "summary") return { files, summary: result };
      files.push(result);
      onFoundFile?.(result);
    }
    throw new Error("The text search ended without a summary.");
  },
);
