import {
  moveAction,
  pageFromFileAction,
  recoverAction,
  renameAction,
  type ContentTransferPlan,
} from "@nido/core";
import { z } from "zod";

const PlanFieldsSchema = z.looseObject({
  schema: z.literal("nido.transfer-plan.v1"),
  id: z.string(),
  operation: z.literal("move"),
  status: z.enum(["ready", "conflict"]),
  sourceRootPath: z.string(),
  sourcePath: z.string(),
  targetRootPath: z.string(),
  targetPath: z.string(),
  nestRootPath: z.string().nullable(),
  conflicts: z.array(z.looseObject({ code: z.string(), path: z.string() })),
  requiresConfirmation: z.literal(true),
});
/** Check the move details here. Core needs the full plan to check each file. */
const PlanSchema = z.custom<ContentTransferPlan>(
  (plan) => PlanFieldsSchema.safeParse(plan).success,
);

const SenderSchema = z.strictObject({
  kind: z.literal("connection"),
  id: z.string(),
  name: z.string(),
});
const NamingSchema = z.strictObject({
  separator: z.enum(["-", "_", ".", " "]),
  lowercase: z.boolean(),
});

const everyChange = {
  /** Absolute path to the Nest. For transfers, use the destination Nest. */
  nestRoot: z.string(),
  /** Deadline to start the change, in milliseconds since the Unix epoch. */
  startBy: z.number(),
};
/** `change-program.ts` receives JSON. Omit functions and Date objects. */
export const ChangeWorkSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...everyChange,
    action: z.literal("move"),
    input: moveAction.input,
    plan: PlanSchema,
    sender: SenderSchema.optional(),
  }),
  z.strictObject({
    ...everyChange,
    action: z.literal("recover"),
    input: recoverAction.input,
    /** Null when the item comes from outside every Nest. */
    sourceNest: z.string().nullable(),
  }),
  z.strictObject({
    ...everyChange,
    action: z.literal("rename"),
    input: renameAction.input,
    /** The path the agent gave, for errors. */
    givenPath: z.string(),
    naming: NamingSchema.optional(),
    sender: SenderSchema.optional(),
  }),
  z.strictObject({
    ...everyChange,
    action: z.literal("page from file"),
    input: pageFromFileAction.input,
    naming: NamingSchema.optional(),
  }),
]);
export type ChangeWork = z.input<typeof ChangeWorkSchema>;

/** One JSON object per line. Only changes that start send `started` before the final report. */
export const ChangeReportSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("started") }),
  z.strictObject({ kind: z.literal("answer"), answer: z.unknown() }),
  /** Another change kept the Nest busy until `startBy`. Nothing was changed. */
  z.strictObject({
    kind: z.literal("busy"),
    running: z.enum(["change", "save", "upload"]).nullable(),
  }),
  /** The message is complete and ready to show. */
  z.strictObject({ kind: z.literal("failed"), message: z.string() }),
]);
export type ChangeReport = z.input<typeof ChangeReportSchema>;

/** The child process already formatted the error. Pass it through unchanged. */
export class ChangeFailedError extends Error {}

/** Every Nest the change can affect. */
export function nestsOf(work: ChangeWork): string[] {
  let source: string | null | undefined;
  if (work.action === "move") source = work.plan.sourceNestRootPath;
  if (work.action === "recover") source = work.sourceNest;
  return [...new Set([work.nestRoot, ...(source ? [source] : [])])];
}
