import { z } from "zod";
import type { ChangeSender } from "../content/change-sender.js";
import type { TransferAuthority } from "../content/transfer-types.js";
import {
  UndoStepSchema,
  type UndoChangeOptions,
  type UndoResult,
} from "../content/undo/undo-types.js";
import { readPathsUndoChanges, undoChange } from "../content/undo/undo.js";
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
      if (!affected) return { paths: undefined, other: null };
      const { paths, other } = affected;
      const otherRoot = other && homePath ? await findNestRootById(homePath, other.nestId) : null;
      return { paths, other: await otherNestTurn(nestRoot, otherRoot, other?.paths) };
    },
  },
);
