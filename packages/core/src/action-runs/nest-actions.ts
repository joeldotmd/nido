import { z } from "zod";
import type { NameSearchResult, PageGroup, ProjectList } from "../content/content-contract.js";
import { findItemsByName } from "../content/name-search.js";
import { listPagesByFolder } from "../content/pages.js";
import { listProjects } from "../content/projects.js";
import type { NestActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import { ItemTypesSchema } from "./entry-schemas.js";
import { ItemSummarySchema } from "./item-schemas.js";
import { nestLists } from "./nest-lists.js";

export const findAction = defineAction(
  actionFacts("find"),
  {
    input: z.strictObject({
      name: z.string(),
      types: ItemTypesSchema.optional(),
      pagesOnly: z.boolean().optional(),
      /** Limit results to folders and pages stored as folders. */
      canContain: z.boolean().optional(),
      /** Exclude this Nest-relative path and everything under it. */
      outside: z.string().optional(),
    }),
    output: z.strictObject({
      items: z.array(ItemSummarySchema),
      truncated: z.boolean(),
    }) satisfies z.ZodType<NameSearchResult>,
  },
  async ({ name, types, pagesOnly, canContain, outside }, context: NestActionContext) =>
    findItemsByName(context.nestRoot, name, {
      ...(await nestLists(context, pagesOnly)),
      sortOrder: context.sortOrder,
      types,
      canContain,
      outside,
    }),
);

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
