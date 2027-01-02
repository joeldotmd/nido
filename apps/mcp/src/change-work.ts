import type {
  ChangeSender,
  ChangeWord,
  ContentTransferPlan,
  moveAction,
  pageFromFileAction,
  PageNaming,
  recoverAction,
  renameAction,
} from "@nido/core";
import type { z } from "zod";

/** `change-program.ts` receives JSON. Omit functions and Date objects. */
export type ChangeWork = {
  /** Absolute path to the Nest. For transfers, use the destination Nest. */
  nestRoot: string;
  /** Deadline to start the change, in milliseconds since the Unix epoch. */
  startBy: number;
} & (
  | {
      action: "move";
      input: z.input<typeof moveAction.input>;
      plan: ContentTransferPlan;
      sender?: ChangeSender;
    }
  | {
      action: "recover";
      input: z.input<typeof recoverAction.input>;
      /** Null when the item comes from outside every Nest. */
      sourceNest: string | null;
    }
  | {
      action: "rename";
      input: z.input<typeof renameAction.input>;
      /** The path the agent gave, for errors. */
      givenPath: string;
      naming?: PageNaming;
      sender?: ChangeSender;
    }
  | {
      action: "page from file";
      input: z.input<typeof pageFromFileAction.input>;
      naming?: PageNaming;
    }
);

/** One JSON object per line. Only changes that start send `started` before the final report. */
export type ChangeReport =
  | { kind: "started" }
  | { kind: "answer"; answer: unknown }
  /** Another change kept the Nest busy until `startBy`. Nothing was changed. */
  | { kind: "busy"; running: ChangeWord | null }
  /** The message is complete and ready to show. */
  | { kind: "failed"; message: string };

/** The child process already formatted the error. Pass it through unchanged. */
export class ChangeFailedError extends Error {}

/** Every Nest the change can affect. */
export function nestsOf(work: ChangeWork): string[] {
  let source: string | null | undefined;
  if (work.action === "move") source = work.plan.sourceNestRootPath;
  if (work.action === "recover") source = work.sourceNest;
  return [...new Set([work.nestRoot, ...(source ? [source] : [])])];
}
