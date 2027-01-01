import { z } from "zod";
import type { UnfinishedTransfer, UnreadableTransfer } from "../content/move-review.js";
import {
  listUnfinishedTransfers,
  readTransferSourceNest,
  recoverContentTransfer,
} from "../content/transfer-recovery.js";
import type { ContentTransferExecutionResult } from "../content/transfer-types.js";
import type { UnfinishedUndo, UnreadableUndo } from "../content/undo/undo-types.js";
import { listUnfinishedUndos } from "../content/undo/undo.js";
import type { NestActionContext, WritingContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";
import { otherNestTurn } from "./other-nest.js";
import { TransferResultSchema } from "./transfer-schemas.js";

const UnfinishedTransferSchema = z.strictObject({
  id: z.string(),
  operation: z.enum(["move", "copy"]),
  sourcePath: z.string(),
  targetPath: z.string(),
  startedAt: z.string(),
  recovery: z.enum(["roll-back", "finish"]),
  running: z.boolean(),
}) satisfies z.ZodType<UnfinishedTransfer>;

const UnreadableTransferSchema = z.strictObject({
  id: z.string(),
  path: z.string(),
  message: z.string(),
  reason: z.enum(["incomplete", "invalid", "not-allowed", "other-transfer"]).optional(),
}) satisfies z.ZodType<UnreadableTransfer>;

const UnfinishedUndoSchema = z.strictObject({
  id: z.string(),
  undoes: z.string(),
  startedAt: z.string(),
  done: z.number(),
  total: z.number(),
  running: z.boolean(),
}) satisfies z.ZodType<UnfinishedUndo>;

const UnreadableUndoSchema = z.strictObject({
  id: z.string(),
  path: z.string(),
  message: z.string(),
}) satisfies z.ZodType<UnreadableUndo>;

export const recoverListAction = defineAction(
  actionFacts("recover list"),
  {
    input: z.strictObject({}),
    output: z.strictObject({
      transfers: z.strictObject({
        transfers: z.array(UnfinishedTransferSchema),
        unreadable: z.array(UnreadableTransferSchema),
      }),
      undos: z.strictObject({
        undos: z.array(UnfinishedUndoSchema),
        unreadable: z.array(UnreadableUndoSchema),
      }),
    }),
  },
  async (
    _input,
    {
      nestRoot,
      list = listUnfinishedTransfers,
      listUndos = listUnfinishedUndos,
    }: NestActionContext & {
      list?: typeof listUnfinishedTransfers;
      listUndos?: typeof listUnfinishedUndos;
    },
  ) => ({ transfers: await list(nestRoot), undos: await listUndos(nestRoot) }),
);

export const recoverAction = defineWritingAction(
  actionFacts("recover"),
  {
    input: z.strictObject({
      id: z.string(),
    }),
    output: TransferResultSchema,
  },
  async (
    { id },
    {
      nestRoot,
      recover = recoverContentTransfer,
    }: NestActionContext &
      WritingContext<ContentTransferExecutionResult> & {
        recover?: typeof recoverContentTransfer;
      },
  ) => recover(nestRoot, id),
  {
    // A stopped transfer can leave files at either path. Wait for all uploads in both Nests.
    readTurn: async ({ id }, { nestRoot }) => {
      const source = await readTransferSourceNest(nestRoot, id);
      return { paths: undefined, other: await otherNestTurn(nestRoot, source, undefined) };
    },
  },
);
