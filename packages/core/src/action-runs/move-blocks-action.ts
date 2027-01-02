import { z } from "zod";
import {
  moveBlocksToPage,
  type Leaving,
  type MoveBlocksOptions,
} from "../content/block-move/move-blocks.js";
import { moveBlocksToFolder } from "../content/block-move/move-to-folder.js";
import type {
  BlockRun,
  MoveBlocksAnswer,
  SkippedLinkPage,
  WrittenPage,
} from "../content/content-contract.js";
import type { IdMap } from "../content/id-map.js";
import { currentPath, type NestActionContext, type WritingContext } from "./context.js";
import { actionFacts } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";

type MoveBlocksContext = NestActionContext &
  WritingContext<MoveBlocksAnswer> &
  Pick<MoveBlocksOptions, "nestId" | "parser" | "authority" | "sender"> & {
    /**
     * Follow the target separately from the source. The same path can refer to different
     * pages if the client read it at different times.
     */
    currentTarget?: (path: string) => string;
    /** Read the Nest's IDs when the turn starts. Without it, Core builds them. */
    idMap?: () => Promise<IdMap>;
    /** Read the Column padding setting when the turn starts. */
    tableColumnPadding?: () => Promise<boolean>;
  };

const PAGE_WRITE_REFUSALS = ["changed-again", "read-only", "not-permitted"] as const;

const BlockRunSchema = z.strictObject({
  parent: z.string().nullable(),
  from: z.number(),
  to: z.number(),
}) satisfies z.ZodType<BlockRun>;

const WrittenPageSchema = z.strictObject({
  path: z.string(),
  revision: z.string(),
}) satisfies z.ZodType<WrittenPage>;

const SkippedLinkPageSchema = z.strictObject({
  path: z.string(),
  reason: z.enum([...PAGE_WRITE_REFUSALS, "git-repository", "unreadable"]),
}) satisfies z.ZodType<SkippedLinkPage>;

const MoveBlocksAnswerSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("moved"),
    changeId: z.string().nullable(),
    source: WrittenPageSchema,
    targets: z.array(WrittenPageSchema),
    links: z.strictObject({ updated: z.number(), skipped: z.array(SkippedLinkPageSchema) }),
  }),
  z.strictObject({
    status: z.literal("in-both"),
    reason: z.enum(["changed", "failed", ...PAGE_WRITE_REFUSALS]),
    targets: z.array(WrittenPageSchema),
  }),
  z.strictObject({
    status: z.enum(["source-changed", "no-such-blocks", "cant-remove", "same-page", "cant-add"]),
  }),
  z.strictObject({
    status: z.enum(PAGE_WRITE_REFUSALS),
    page: z.enum(["source", "target"]),
  }),
]) satisfies z.ZodType<MoveBlocksAnswer>;

/** Paths are relative to the Nest, not `folder`. */
export const moveBlocksAction = defineWritingAction(
  actionFacts("move blocks"),
  {
    input: z.strictObject({
      path: z.string(),
      /** The page's revision when the blocks were selected. */
      revision: z.string(),
      blocks: BlockRunSchema,
      /** A folder if `newPages` is set, otherwise a page. */
      target: z.string(),
      /** Make one page per block or one page for all blocks. */
      newPages: z.enum(["each", "one"]).optional(),
    }),
    output: MoveBlocksAnswerSchema,
  },
  async ({ path, revision, blocks, target, newPages }, context: MoveBlocksContext) => {
    const { nestRoot, nestId, parser, authority, sender, naming, currentTarget } = context;
    const leaving: Leaving = { path: currentPath(context, path), revision, blocks };
    const to = currentTarget ? currentTarget(target) : currentPath(context, target);
    const options: MoveBlocksOptions = {
      parser,
      nestId,
      authority,
      sender,
      idMap: await context.idMap?.(),
      tableColumnPadding: await context.tableColumnPadding?.(),
    };
    return newPages === undefined
      ? moveBlocksToPage(nestRoot, { ...leaving, target: to }, options)
      : moveBlocksToFolder(nestRoot, { ...leaving, folder: to, newPages }, { ...options, naming });
  },
  // The move runs alone because it can change the source, the target, and pages that link
  // to the blocks. No existing file or folder moves, so uploads can continue.
  () => [],
);
