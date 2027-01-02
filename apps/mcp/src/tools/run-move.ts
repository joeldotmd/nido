import { setTimeout as sleep } from "node:timers/promises";
import { findTransfer, moveAction, readTransferProgress, type FoundTransfer } from "@nido/core";
import { z } from "zod";
import { startChange } from "../change-process.js";
import { ChangeFailedError, nestsOf, type ChangeWork } from "../change-work.js";
import type { KeptPreview, MovePreviews } from "../move-previews.js";
import { MAX_WAIT_MS, NestBusyError } from "../nest-turn.js";
import { dropIdMaps } from "./change-place.js";
import {
  MoveAnswerSchema,
  placeOfPlan,
  resultAnswer,
  runningAnswer,
  stoppedAnswer,
  type MoveAnswer,
} from "./move-answers.js";
import { endedAnswer, findInNests } from "./find-transfer.js";
import { moveError } from "./move-conflicts.js";
import { toolError } from "./place.js";
import { withReplace } from "./preview-move.js";
import { defineTool, type ToolContext } from "./tool.js";

const LOOK_AGAIN_MS = 250;

/** Check the transfer record for a move that may have outlived its connection. */
async function answerFromRecord(
  id: string,
  found: FoundTransfer,
  until: number,
  context: ToolContext,
): Promise<MoveAnswer | null> {
  const { nestRoot } = found;
  let move: FoundTransfer | null = found;
  while (move?.state === "unfinished" && move.running && performance.now() < until) {
    await sleep(LOOK_AGAIN_MS, undefined, { signal: context.signal });
    move = await findTransfer(nestRoot, id);
  }
  if (!move) return null;
  if (move.state === "ended") return endedAnswer(id, move, context);
  const place = { id, nestRoot, from: move.from, to: move.to };
  if (!move.running) return stoppedAnswer(place);
  return runningAnswer(place, await readTransferProgress(nestRoot, id).catch(() => null));
}

export function createRunMoveTool(previews: MovePreviews) {
  function start({ plan }: KeptPreview, until: number, context: ToolContext) {
    const { app } = context;
    const work: ChangeWork = {
      action: "move",
      nestRoot: placeOfPlan(plan).nestRoot,
      startBy: Date.now() + (until - performance.now()),
      input: { previewId: plan.id },
      plan,
      sender: app && { kind: "connection", id: app.id, name: app.name },
    };
    return startChange(work, moveAction.output, async () => {
      previews.renew(plan.id);
      await dropIdMaps(nestsOf(work), context);
    });
  }

  async function runKept(
    preview: KeptPreview,
    until: number,
    context: ToolContext,
  ): Promise<MoveAnswer> {
    const { plan } = preview;
    const place = placeOfPlan(plan);
    const { signal } = context;
    // The move may have started just before the child received the cancellation request.
    if (preview.run?.calledOff) {
      const end = await preview.run.wait({ until, signal });
      if (end.kind !== "answer" && end.kind !== "running") preview.run = undefined;
    }
    const run = (preview.run ??= start(preview, until, context));
    const end = await run.wait({ until, signal });
    if (end.kind === "answer" && end.answer.status !== "interrupted")
      return resultAnswer(place, plan, end.answer);
    if (end.kind === "running") {
      const progress = await readTransferProgress(place.nestRoot, plan.id).catch(() => null);
      const one = plan.snapshot?.kind === "directory" ? "folder" : "file";
      return runningAnswer(place, progress, one);
    }
    // Check the record in case recovery finished the move or the child exited without a result.
    const move = await findTransfer(place.nestRoot, plan.id).catch(() => null);
    const isSame =
      end.kind === "answer" && !(move?.state === "ended" && move.record.outcome === "complete");
    if (isSame) return resultAnswer(place, plan, end.answer);
    const answer = move && (await answerFromRecord(plan.id, move, until, context));
    if (answer) return answer;
    // Clear the cached run so a later call can reuse the preview.
    preview.run = undefined;
    if (end.kind === "busy") throw new NestBusyError(end.running);
    if (end.kind === "failed") throw new ChangeFailedError(end.message);
    throw new Error("The server couldn't confirm whether the move finished.");
  }

  return defineTool({
    name: "run_move",
    description:
      "Run a previewed move by its ID. The move is blocked if anything changed since the preview. Calling this tool again with the same ID won't move the item twice.",
    input: z.strictObject({ id: z.string() }),
    output: MoveAnswerSchema,
    changes: {
      action: ({ id }) =>
        previews.get(id)?.plan.replacesTarget ? withReplace(moveAction.facts) : moveAction.facts,
      operation: "run move",
      itemName: ({ id }) => id,
      // Replacing an existing item moves it to the trash.
      destructive: true,
    },
    run: async ({ id }, context) => {
      const until = performance.now() + (context.maxWaitMs ?? MAX_WAIT_MS);
      const preview = previews.get(id);
      if (preview) {
        try {
          return { answer: await runKept(preview, until, context) };
        } catch (error) {
          throw moveError(preview.plan, error);
        }
      }
      const answer = await findInNests(id, context)
        .then((found) =>
          found?.operation === "move" ? answerFromRecord(id, found, until, context) : null,
        )
        .catch((error: unknown) => {
          throw toolError(`run move \`${id}\``, error);
        });
      if (!answer) throw new Error("No matching move preview found. Preview the move again.");
      return { answer };
    },
  });
}
