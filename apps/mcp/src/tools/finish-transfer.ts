import { findTransfer, recoverAction } from "@nido/core";
import { z } from "zod";
import { startChange } from "../change-process.js";
import { nestsOf, type ChangeWork } from "../change-work.js";
import { MAX_WAIT_MS } from "../nest-turn.js";
import { dropIdMaps } from "./change-place.js";
import { endedAnswer, findInNests } from "./find-transfer.js";
import { MoveAnswerSchema, type MoveAnswer } from "./move-answers.js";
import { PlaceError, toolError } from "./place.js";
import { defineTool, type ToolContext } from "./tool.js";

const stillRunning = () =>
  new PlaceError("it's still running. Check `list_unfinished_transfers` again in a moment");

async function finish(id: string, context: ToolContext): Promise<MoveAnswer> {
  const { signal, maxWaitMs = MAX_WAIT_MS } = context;
  const until = performance.now() + maxWaitMs;
  const startBy = Date.now() + maxWaitMs;
  let found = await findInNests(id, context);
  if (found?.state === "unfinished") {
    if (found.running) throw stillRunning();
    const { nestRoot, sourceNest } = found;
    const work: ChangeWork = { action: "recover", nestRoot, startBy, input: { id }, sourceNest };
    const change = startChange(work, recoverAction.output, () =>
      dropIdMaps(nestsOf(work), context),
    );
    const end = await change.wait({ until, signal });
    if (end.kind === "running") throw stillRunning();
    if (end.kind === "busy")
      throw new PlaceError(
        `${end.running === "upload" ? "an upload" : "another change"} is still running in this Nest. Try again in a moment`,
      );
    // The record has the result, even when another program finished the transfer first.
    found = await findTransfer(nestRoot, id);
  }
  if (!found)
    throw new PlaceError(
      "no unfinished move or copy has this ID. Use `list_unfinished_transfers` to check the ID",
    );
  if (found.state === "ended") return endedAnswer(id, found, context);
  if (found.running) throw stillRunning();
  throw new PlaceError(
    "the transfer stopped again. Check `list_unfinished_transfers` to see what remains",
  );
}

export const finishTransferTool = defineTool({
  name: "finish_transfer",
  description:
    "Finish a move or copy that didn't finish. Give its ID from `list_unfinished_transfers`. If it stopped while copying, this removes the copies and lists any files it kept.",
  input: z.strictObject({ id: z.string() }),
  output: MoveAnswerSchema,
  changes: {
    action: recoverAction.facts,
    operation: "finish transfer",
    itemName: ({ id }) => id,
    // Recovery can delete copies left by an interrupted transfer.
    destructive: true,
  },
  run: async ({ id }, context) => {
    try {
      return { answer: await finish(id, context) };
    } catch (error) {
      throw toolError(`finish transfer \`${id}\``, error);
    }
  },
});
