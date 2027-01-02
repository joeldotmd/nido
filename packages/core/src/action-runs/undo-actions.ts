import { z } from "zod";
import type { ChangeSender } from "../content/change-sender.js";
import type { TransferAuthority } from "../content/transfer-types.js";
import {
  UndoStepSchema,
  type UndoChangeOptions,
  type UndoResult,
} from "../content/undo/undo-types.js";
import {
  readPathsUndoChanges,
  readUnfinishedUndo,
  recoverUndo,
  undoChange,
} from "../content/undo/undo.js";
import { findNestRootById } from "../nests/nest-details.js";
import type { NestActionContext, WritingContext } from "./context.js";
import { actionFacts } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";
import { otherNestTurn } from "./other-nest.js";

const UndoResultSchema = z.strictObject({
  id: z.string(),
  undid: z.string(),
  steps: z.array(UndoStepSchema),
}) satisfies z.ZodType<UndoResult>;

/** For moves between Nests, use `homePath` to find the other Nest. */
type UndoRunContext<Answer> = NestActionContext &
  WritingContext<Answer> & {
    /** Records how the undo was authorized. */
    authority: TransferAuthority;
    sender?: ChangeSender;
  } & Pick<UndoChangeOptions, "aroundStep" | "onMove">;

type UndoContext = UndoRunContext<UndoResult> & {
  /** Pass an ID for the undo if the client needs it before the undo starts. */
  undoId?: string;
  undo?: typeof undoChange;
};

export const undoAction = defineWritingAction(
  actionFacts("undo"),
  {
    /** Pass the change ID to undo it or the undo ID to redo it. */
    input: z.strictObject({ changeId: z.string() }),
    output: UndoResultSchema,
  },
  async ({ changeId }, context: UndoContext) => {
    const { nestRoot, homePath = null, authority, sender, undoId, aroundStep, onMove } = context;
    return (context.undo ?? undoChange)(nestRoot, changeId, {
      authority,
      homePath,
      sender,
      id: undoId,
      aroundStep,
      onMove,
    });
  },
  {
    readTurn: async ({ changeId }, { nestRoot, homePath = null }) => {
      const affected = await readPathsUndoChanges(nestRoot, changeId, homePath);
      // A change in progress may have no record yet. When the paths are unknown, `undefined`
      // waits for all uploads. An empty list skips the wait.
      // Undo also waits for all uploads if it needs more than one move, trash, or restore step.
      if (!affected) return { paths: undefined, other: null };
      const { paths, other } = affected;
      const otherRoot = other && homePath ? await findNestRootById(homePath, other.nestId) : null;
      return { paths, other: await otherNestTurn(nestRoot, otherRoot, other?.paths) };
    },
  },
);

type UndoRecoverContext = UndoRunContext<UndoResult | null> & { recoverUndo?: typeof recoverUndo };

/** Returns null if no unfinished undo in this Nest has the ID. */
export const undoRecoverAction = defineWritingAction(
  actionFacts("undo recover"),
  {
    /** The stopped undo has its own ID, distinct from the original change ID. */
    input: z.strictObject({ id: z.string() }),
    output: UndoResultSchema.nullable(),
  },
  async ({ id }, context: UndoRecoverContext) => {
    const { nestRoot, homePath = null, authority, sender, aroundStep, onMove } = context;
    const recover = context.recoverUndo ?? recoverUndo;
    return recover(nestRoot, id, { authority, homePath, sender, aroundStep, onMove });
  },
  {
    // An interrupted move can leave files at either path. Wait for all uploads in this Nest
    // and in the other Nest if the undo journal names one.
    readTurn: async ({ id }, { nestRoot, homePath }) => {
      const otherId = (await readUnfinishedUndo(nestRoot, id))?.otherNestId;
      const otherRoot = otherId && homePath ? await findNestRootById(homePath, otherId) : null;
      return { paths: undefined, other: await otherNestTurn(nestRoot, otherRoot, undefined) };
    },
  },
);
