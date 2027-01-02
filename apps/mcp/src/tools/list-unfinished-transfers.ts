import { join } from "node:path";
import { findTransfer, recoverListAction, runAction } from "@nido/core";
import { z } from "zod";
import { OutsideRootsError, placeOfFile, requireAbsolute } from "./change-place.js";
import { PlaceError, toolError } from "./place.js";
import { rootsIn } from "./roots.js";
import { defineTool, type ToolContext } from "./tool.js";

const InputSchema = z.strictObject({ nest: z.string().optional() });

const OutputSchema = z.object({
  transfers: z.array(
    z.object({
      id: z.string(),
      operation: z.enum(["move", "copy"]),
      from: z.string(),
      to: z.string(),
      startedAt: z.string(),
      running: z.boolean(),
      message: z.string(),
    }),
  ),
  unreadable: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
type Answer = z.output<typeof OutputSchema>;

async function nestsToCheck(nest: string | undefined, context: ToolContext): Promise<string[]> {
  if (nest === undefined)
    return (await rootsIn(context)).flatMap(({ kind, path }) => (kind === "nest" ? [path] : []));
  requireAbsolute(nest, "Nest");
  const { nestRoot } = await placeOfFile(nest, context).then(
    ({ place }) => place,
    (error: unknown) => {
      if (error instanceof OutsideRootsError) return { nestRoot: null };
      throw error;
    },
  );
  if (nestRoot === null)
    throw new PlaceError(
      `\`${nest}\` isn't in any of the user's Nests. Use \`list_roots\` to see the user's Nests`,
    );
  return [nestRoot];
}

function whatFinishingDoes(operation: "move" | "copy", recovery: "roll-back" | "finish"): string {
  if (recovery === "roll-back")
    return "`finish_transfer` will remove the copied files and list any it keeps.";
  return `\`finish_transfer\` will complete the ${operation}.`;
}

export const listUnfinishedTransfersTool = defineTool({
  name: "list_unfinished_transfers",
  description:
    "List moves and copies that didn't finish or are still running, including those started in the app or terminal. Give a Nest's absolute path as `nest` to check just that Nest. Otherwise, the tool checks all Nests.",
  input: InputSchema,
  output: OutputSchema,
  run: async ({ nest }, context) => {
    const transfers: Answer["transfers"] = [];
    const unreadable: NonNullable<Answer["unreadable"]> = [];
    try {
      for (const nestRoot of await nestsToCheck(nest, context)) {
        const found = await runAction(recoverListAction, {}, { folder: nestRoot, nestRoot });
        for (const { id, operation, startedAt, recovery } of found.transfers.transfers) {
          // The list uses Nest-relative paths. The transfer record gives us absolute paths.
          const transfer = await findTransfer(nestRoot, id).catch(() => null);
          // The transfer may have finished or become unreadable since we listed it.
          if (transfer?.state !== "unfinished") continue;
          const { from, to, running } = transfer;
          const message = running
            ? "This transfer is still running. Wait for it to finish."
            : whatFinishingDoes(operation, recovery);
          transfers.push({ id, operation, from, to, startedAt, running, message });
        }
        for (const record of found.transfers.unreadable) {
          const path = join(nestRoot, record.path);
          const message = `Unable to read the transfer record at \`${path}\`. Tell the user which record you couldn't read.`;
          unreadable.push({ path, message });
        }
      }
    } catch (error) {
      throw toolError("list unfinished transfers", error);
    }
    return {
      answer: { transfers, unreadable: unreadable.length > 0 ? unreadable : undefined },
    };
  },
});
