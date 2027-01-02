import { lstat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { movePreviewAction, runAction, trashAddAction, type ContentTransferPlan } from "@nido/core";
import { moveReview } from "@nido/core/move-review";
import type { ActionFacts } from "@nido/core/actions";
import { z } from "zod";
import type { MovePreviews } from "../move-previews.js";
import { MAX_WAIT_MS } from "../nest-turn.js";
import { followFolder, OutsideRootsError, placeOf } from "./change-place.js";
import { ConflictSchema, MAX_FILES, UnfixedSchema, unfixedLinks } from "./move-answers.js";
import {
  inRepository,
  moveConflicts,
  MoveRefusedError,
  outsideNests,
  planPaths,
  previewError,
  relativePath,
} from "./move-conflicts.js";
import { defineTool, type ToolContext } from "./tool.js";

const MAX_EDITS = 200;

const InputSchema = z.strictObject({
  from: z.string(),
  to: z.string(),
  ifTaken: movePreviewAction.input.shape.ifTaken,
  leaveLinks: z.boolean().optional(),
  leaveLinksIn: z.array(z.string()).optional(),
  showEdits: z.boolean().optional().describe("Show each changed line"),
});
type Input = z.output<typeof InputSchema>;

const OutputSchema = z.object({
  status: z.enum(["ready", "conflict", "checking"]),
  id: z.string().optional(),
  from: z.string(),
  to: z.string(),
  conflicts: z.array(ConflictSchema).optional(),
  links: z.string().optional(),
  files: z
    .array(
      z.object({
        path: z.string(),
        moves: z.string().optional(),
        links: z.string(),
        edits: z
          .array(z.object({ line: z.number(), before: z.string(), after: z.string() }))
          .optional(),
      }),
    )
    .optional(),
  /** Number of files omitted from the preview. */
  moreFiles: z.number().optional(),
  moreEdits: z.number().optional(),
  unfixed: z.array(UnfixedSchema).optional(),
  moreUnfixed: z.number().optional(),
  message: z.string().optional(),
});
type Answer = z.output<typeof OutputSchema>;

/** Replacement requires delete permission because it moves the existing item to the trash. */
export const withReplace = (facts: ActionFacts): ActionFacts => ({
  ...facts,
  rights: [...new Set([...facts.rights, ...trashAddAction.facts.rights])],
});

function requireAbsolute(path: string): void {
  if (!isAbsolute(path)) throw new MoveRefusedError(relativePath);
}

/** Keeps the last name as written, so Core can refuse a symlink instead of moving its target. */
async function followParent(path: string): Promise<string> {
  const wanted = resolve(path);
  return join((await followFolder(dirname(wanted))).folder, basename(wanted));
}

async function nestPlace(path: string, context: ToolContext) {
  requireAbsolute(path);
  const real = await followParent(path);
  const {
    kind,
    root,
    path: inside,
  } = await placeOf(real, context).catch((error: unknown) => {
    throw error instanceof OutsideRootsError ? new MoveRefusedError(outsideNests(path)) : error;
  });
  if (kind !== "nest") throw new MoveRefusedError(inRepository);
  return { root, inside, real };
}

const isGitEntry = (path: string) => path === ".git" || path.endsWith("/.git");

async function planMove(input: Input, context: ToolContext): Promise<ContentTransferPlan> {
  const from = await nestPlace(input.from, context);
  const to = await nestPlace(input.to, context);
  // Reject a repository before scanning its contents.
  if (await lstat(join(from.real, ".git")).catch(() => null))
    throw new MoveRefusedError(inRepository);
  const leaveLinksIn = input.leaveLinksIn;
  leaveLinksIn?.forEach(requireAbsolute);
  const kept = Promise.withResolvers<ContentTransferPlan>();
  await runAction(
    movePreviewAction,
    {
      from: from.inside,
      to: to.inside,
      ifTaken: input.ifTaken,
      leaveLinks: input.leaveLinks,
      leaveLinksIn: leaveLinksIn && (await Promise.all(leaveLinksIn.map(followParent))),
    },
    { sourceFolder: from.root, folder: to.root, keepPlan: kept.resolve },
  );
  const plan = await kept.promise;
  if (plan.snapshot?.entries.some(({ path }) => isGitEntry(path)))
    throw new MoveRefusedError(inRepository);
  return plan;
}

async function answerFor(plan: ContentTransferPlan, showEdits: boolean): Promise<Answer> {
  const { id, links } = plan;
  const paths = planPaths(plan);
  if (plan.status === "conflict")
    return {
      status: "conflict",
      id,
      ...paths,
      conflicts: await moveConflicts(plan.conflicts, plan, "preview"),
    };
  const review = moveReview(plan);
  let editsLeft = MAX_EDITS;
  const files = review.files.slice(0, MAX_FILES).map((file, index) => {
    const edits = showEdits ? file.edits.slice(0, editsLeft) : [];
    editsLeft -= edits.length;
    return {
      path: join(links?.files[index]?.nestRootPath ?? "", file.path),
      moves: file.moves ?? undefined,
      links: file.links,
      edits: edits.length > 0 ? edits : undefined,
    };
  });
  const allEdits = review.files.reduce((sum, file) => sum + file.edits.length, 0);
  const moreEdits = showEdits ? allEdits - (MAX_EDITS - editsLeft) : 0;
  const nests = [...(links?.breaking ?? []), ...(links?.skipped ?? [])].map(
    (entry) => entry.nestRootPath,
  );
  return {
    status: "ready",
    id,
    ...paths,
    links: review.links,
    files: files.length > 0 ? files : undefined,
    moreFiles: review.files.length > files.length ? review.files.length - files.length : undefined,
    moreEdits: moreEdits > 0 ? moreEdits : undefined,
    ...unfixedLinks(review.unfixed, nests),
  };
}

export function createPreviewMoveTool(previews: MovePreviews) {
  /** Calls with the same input share a check, even if the first call times out. */
  const checks = new Map<string, Promise<ContentTransferPlan>>();

  return defineTool({
    name: "preview_move",
    description:
      "Preview moving or renaming a page, file, or folder. This changes nothing. Give absolute paths for `from` and `to`, including the new name in `to`. Both must be in Nests, which can be different. The preview lists links to update and any it can't fix. Set `showEdits` to true to see each changed line. Use `leaveLinks` to skip all link updates or `leaveLinksIn` to skip them in specific files and folders.",
    input: InputSchema,
    output: OutputSchema,
    changes: {
      action: ({ ifTaken }) =>
        ifTaken === "replace" ? withReplace(movePreviewAction.facts) : movePreviewAction.facts,
      operation: "move",
      itemName: ({ from }) => from,
      readOnly: true,
    },
    run: async (input, context) => {
      const { from, to, ifTaken, leaveLinks, leaveLinksIn, showEdits = false } = input;
      const key = JSON.stringify([from, to, ifTaken, leaveLinks, leaveLinksIn]);
      let check = checks.get(key);
      if (!check) {
        check = planMove(input, context).then((plan) => {
          previews.add(plan);
          return plan;
        });
        checks.set(key, check);
      }
      const limit = Promise.withResolvers<null>();
      const timer = setTimeout(() => limit.resolve(null), context.maxWaitMs ?? MAX_WAIT_MS);
      try {
        const plan = await Promise.race([check, limit.promise]);
        if (plan === null)
          return {
            answer: {
              status: "checking" as const,
              from,
              to,
              message:
                "The move is still being checked. Call `preview_move` again with the same input for the result.",
            },
          };
        // A later call checks again, since files can change in between.
        checks.delete(key);
        return { answer: await answerFor(plan, showEdits) };
      } catch (error) {
        checks.delete(key);
        throw previewError(from, error);
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
