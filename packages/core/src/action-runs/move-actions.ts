import { relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { ChangeSender } from "../content/change-sender.js";
import { moveReview, type MoveReview } from "../content/move-review.js";
import { executeContentTransfer } from "../content/transfer-execution.js";
import { isPathInside } from "../content/transfer-path.js";
import { planContentTransfer } from "../content/transfer-plan.js";
import type {
  ContentTransferExecutionResult,
  ContentTransferOperation,
  ContentTransferPlan,
  TransferAuthority,
} from "../content/transfer-types.js";
import type { ActionContext, NestActionContext, WritingContext } from "./context.js";
import { actionFacts, defineAction, type Action } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";
import { otherNestTurn } from "./other-nest.js";
import { TransferConflictSchema, TransferResultSchema } from "./transfer-schemas.js";

type PreviewContext = ActionContext & {
  /** The absolute path of the folder where `from` starts. Defaults to `folder`. */
  sourceFolder?: string;
  /** Keep the plan in the client. It contains file hashes the caller shouldn't receive. */
  keepPlan: (plan: ContentTransferPlan) => void;
  /** Supplies the plan ID first, then any new IDs the copy needs. */
  idFactory?: () => string;
  plan?: typeof planContentTransfer;
};

const PreviewInputSchema = z.strictObject({
  from: z.string(),
  /** The destination path includes the item's name. */
  to: z.string(),
  /**
   * `replace` moves the existing item to trash. A copy onto its own path always uses
   * `keep-both` to preserve the original.
   */
  ifTaken: z.enum(["keep-both", "replace"]).optional(),
  /** Leave every link as written. */
  leaveLinks: z.boolean().optional(),
  /** Skip link edits in these files and folders. Relative paths start at `folder`. */
  leaveLinksIn: z.array(z.string()).optional(),
});

const MoveReviewSchema = z.strictObject({
  links: z.string(),
  files: z.array(
    z.strictObject({
      path: z.string(),
      moves: z.string().nullable(),
      links: z.string(),
      edits: z.array(z.strictObject({ line: z.number(), before: z.string(), after: z.string() })),
    }),
  ),
  unfixed: z.array(
    z.strictObject({
      path: z.string(),
      line: z.number().nullable(),
      link: z.string().nullable(),
      reason: z.string(),
    }),
  ),
}) satisfies z.ZodType<MoveReview>;

const PreviewSchema = z.strictObject({
  id: z.string(),
  status: z.enum(["ready", "conflict"]),
  /** Relative to the folder where `from` starts. */
  from: z.string(),
  /** Relative to `folder`. With `keep-both`, the name may include a number. */
  to: z.string(),
  conflicts: z.array(TransferConflictSchema),
  /** Link edits are available only when the plan is ready. */
  review: MoveReviewSchema.nullable(),
});

function previewOf(operation: ContentTransferOperation) {
  return defineAction(
    actionFacts(`${operation} preview`),
    { input: PreviewInputSchema, output: PreviewSchema },
    async (
      { from, to, ifTaken, leaveLinks = false, leaveLinksIn = [] },
      context: PreviewContext,
    ) => {
      const { folder, sourceFolder = folder, idFactory, plan = planContentTransfer } = context;
      const planned = await plan(operation, sourceFolder, from, folder, to, {
        idFactory,
        ifTaken,
        leaveLinks,
        leaveLinksIn: leaveLinksIn.map((path) => resolve(folder, path)),
      });
      context.keepPlan(planned);
      return {
        id: planned.id,
        status: planned.status,
        from: planned.sourcePath,
        to: planned.targetPath,
        conflicts: planned.conflicts,
        review: planned.status === "ready" ? moveReview(planned) : null,
      };
    },
  );
}

export const movePreviewAction = previewOf("move");
export const copyPreviewAction = previewOf("copy");

type RunContext = NestActionContext &
  WritingContext<ContentTransferExecutionResult> & {
    /** Returns the plan the client kept under this preview ID. */
    keptPlan: (previewId: string) => ContentTransferPlan | undefined;
    /** Only the client can confirm the transfer through the context. */
    confirmed: true;
    /** Records how the transfer was authorized. */
    authority: TransferAuthority;
    sender?: ChangeSender;
    execute?: typeof executeContentTransfer;
  };

const RunInputSchema = z.strictObject({ previewId: z.string() });

// An item can come from outside this Nest. Only paths inside it can overlap its uploads.
function pathsInNest(nestRoot: string, plan: ContentTransferPlan): string[] {
  return [
    resolve(plan.sourceRootPath, plan.sourcePath),
    resolve(plan.targetRootPath, plan.targetPath),
  ]
    .filter((path) => isPathInside(nestRoot, path))
    .map((path) => relative(nestRoot, path).split(sep).join("/") || ".");
}

function runOf(
  operation: ContentTransferOperation,
): Action<typeof RunInputSchema, typeof TransferResultSchema, RunContext> {
  const running = defineWritingAction(
    actionFacts(operation),
    { input: RunInputSchema, output: TransferResultSchema },
    async (_input, context: RunContext & { plan: ContentTransferPlan }) => {
      const { plan, confirmed, authority, sender, execute = executeContentTransfer } = context;
      return execute(plan, { confirmed, planId: plan.id, authority, sender });
    },
    {
      readTurn: async (_input, { nestRoot, plan }) => {
        const source = plan.sourceNestRootPath;
        const sourcePaths = source ? pathsInNest(source, plan) : [];
        return {
          paths: pathsInNest(nestRoot, plan),
          other: await otherNestTurn(nestRoot, source, sourcePaths),
        };
      },
    },
  );
  return {
    ...running,
    run: async ({ previewId }, context) => {
      const plan = context.keptPlan(previewId);
      if (plan?.id !== previewId || plan.operation !== operation) {
        throw new Error(`No matching ${operation} preview found. Preview the ${operation} again.`);
      }
      return running.run({ previewId }, { ...context, plan });
    },
  };
}

export const moveAction = runOf("move");
export const copyAction = runOf("copy");
