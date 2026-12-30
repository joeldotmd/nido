import { z } from "zod";
import type { NameSearchResult, PageGroup, ProjectList } from "../content/content-contract.js";
import { findItems, type ItemSearch } from "../content/item-search.js";
import { findItemsByName } from "../content/name-search.js";
import { listPagesByFolder } from "../content/pages.js";
import { PathPatternError } from "../content/path-pattern.js";
import { listProjects } from "../content/projects.js";
import type { ActionContext, NestActionContext } from "./context.js";
import { ActionInputError, actionFacts, defineAction } from "./define-action.js";
import { ItemTypesSchema } from "./entry-schemas.js";
import { ItemSummarySchema } from "./item-schemas.js";
import { nestLists } from "./nest-lists.js";

const NAME_SEARCH_ONLY = ["pagesOnly", "canContain", "outside"] as const;

export const findAction = defineAction(
  actionFacts("find"),
  {
    input: z
      .strictObject({
        /** Part of a name, ignoring case and accents. */
        name: z.string().optional(),
        /** A pattern with `/` matches the full path relative to the Nest root or `folder`. */
        pattern: z.string().optional(),
        caseSensitive: z.boolean().optional(),
        types: ItemTypesSchema.optional(),
        pagesOnly: z.boolean().optional(),
        /** Limit results to folders and pages stored as folders. */
        canContain: z.boolean().optional(),
        /** Exclude this Nest-relative path and everything under it. */
        outside: z.string().optional(),
      })
      .refine(({ name, pattern }) => (name === undefined) !== (pattern === undefined), {
        error: "Provide exactly one of `name` or `pattern`.",
      })
      .refine(({ name, caseSensitive }) => name === undefined || caseSensitive === undefined, {
        path: ["caseSensitive"],
        error: "Set `caseSensitive` only when searching by pattern.",
      }),
    output: z.strictObject({
      items: z.array(ItemSummarySchema),
      truncated: z.boolean(),
      /** Only searches outside a Nest report unreadable folder counts and early stops. */
      unreadable: z.number().optional(),
      stopped: z.boolean().optional(),
    }) satisfies z.ZodType<NameSearchResult>,
  },
  async (input, context: ActionContext) => {
    const { nestRoot, folder, hidden, sortOrder } = context;
    const { name, pattern = "", caseSensitive = false, types, canContain, outside } = input;
    const nameInNest = name !== undefined && nestRoot !== undefined;
    const refused = nameInNest ? [] : NAME_SEARCH_ONLY.filter((field) => input[field]);
    if (refused.length > 0) {
      const reason = "Use this filter only when searching by name in a Nest.";
      throw new ActionInputError(
        "find",
        refused.map((field) => ({ field, reason })),
      );
    }
    const query = name === undefined ? { pattern, caseSensitive } : { name };
    if (nestRoot === undefined) {
      const found = foundItems(
        pattern,
        await findItems({ folder }, query, { hidden, sortOrder, types }),
      );
      const { items, truncated, unreadable, stopped } = found;
      return { items, truncated, unreadable, stopped: stopped === "limit" };
    }
    const lists = await nestLists({ ...context, nestRoot }, input.pagesOnly);
    if (name !== undefined) {
      return findItemsByName(nestRoot, name, { ...lists, sortOrder, types, canContain, outside });
    }
    const { items, truncated } = foundItems(
      pattern,
      await findItems({ nest: nestRoot }, query, { ...lists, sortOrder, types }),
    );
    return { items, truncated };
  },
);

function foundItems(pattern: string, search: ItemSearch) {
  if (search.status === "invalid-pattern") throw new PathPatternError(pattern, search.problem);
  return search;
}

export const pagesAction = defineAction(
  actionFacts("pages"),
  {
    input: z.strictObject({ pagesOnly: z.boolean().optional() }),
    output: z.array(
      z.strictObject({
        groupPath: z.string(),
        groupName: z.string(),
        pages: z.array(ItemSummarySchema),
      }) satisfies z.ZodType<PageGroup>,
    ),
  },
  async ({ pagesOnly }, context: NestActionContext) =>
    listPagesByFolder(context.nestRoot, {
      ...(await nestLists(context, pagesOnly)),
      sortOrder: context.pagesSortOrder,
      nestName: context.nestName,
    }),
);

export const projectsAction = defineAction(
  actionFacts("projects"),
  {
    input: z.strictObject({}),
    output: z.strictObject({
      items: z.array(ItemSummarySchema),
      hidden: z.array(ItemSummarySchema),
    }) satisfies z.ZodType<ProjectList>,
  },
  async (_input, context: NestActionContext) =>
    listProjects(context.nestRoot, await nestLists(context)),
);
