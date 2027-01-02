import { join } from "node:path";
import {
  keptPathText,
  type ContentTransferPlan,
  type moveAction,
  type FoundTransfer,
} from "@nido/core";
import {
  moveLinkResultReview,
  plural,
  type MoveReplaced,
  type MoveReviewLinkResult,
  type MoveReviewUnfixed,
  type TransferProgressReport,
} from "@nido/core/move-review";
import { z } from "zod";
import { moveConflicts, planPaths } from "./move-conflicts.js";

export const ConflictSchema = z.object({
  code: z.string(),
  path: z.string(),
  message: z.string(),
});

export const UnfixedSchema = z.object({
  path: z.string(),
  line: z.number().optional(),
  link: z.string().optional(),
  reason: z.string(),
});

/** Limit long lists so a large folder doesn't fill the agent's context window. */
export const MAX_FILES = 100;

export const MoveAnswerSchema = z.object({
  status: z.enum(["complete", "running", "blocked", "rolled-back", "stopped"]),
  id: z.string().optional(),
  changeId: z.string().optional(),
  /** Omitted when the source Nest is unknown or no longer registered. */
  from: z.string().optional(),
  to: z.string(),
  links: z.string().optional(),
  unfixed: z.array(UnfixedSchema).optional(),
  moreUnfixed: z.number().optional(),
  /** The item moved to the trash during replacement. */
  replaced: z
    .object({ id: z.string(), name: z.string(), kind: z.string(), path: z.string() })
    .optional(),
  conflicts: z.array(ConflictSchema).optional(),
  kept: z.array(z.string()).optional(),
  message: z.string().optional(),
});
export type MoveAnswer = z.infer<typeof MoveAnswerSchema>;
export type MoveResult = z.output<typeof moveAction.output>;

/** Absolute paths for the move, including the destination Nest root. */
export type MovePlace = { id: string; from?: string; to: string; nestRoot: string };

/** Limit the list and resolve each link path against the corresponding Nest in `nests`. */
export function unfixedLinks(unfixed: MoveReviewUnfixed[], nests: string[]) {
  const shown = unfixed.slice(0, MAX_FILES).map(({ path, line, link, reason }, index) => ({
    path: join(nests[index] ?? "", path),
    line: line ?? undefined,
    link: link ?? undefined,
    reason,
  }));
  return {
    unfixed: shown.length > 0 ? shown : undefined,
    moreUnfixed: unfixed.length > shown.length ? unfixed.length - shown.length : undefined,
  };
}

const replacedAnswer = (replaced: MoveReplaced | null | undefined, nestRoot: string) =>
  replaced
    ? {
        id: replaced.id,
        name: replaced.name,
        kind: replaced.kind,
        path: join(nestRoot, replaced.path),
      }
    : undefined;

const unable = ({ from, to }: MovePlace) => `Unable to move \`${from ?? to}\`:`;
const inTrash = "The item listed in `replaced` is in the trash.";
const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");

export function completeAnswer(
  place: MovePlace,
  links: MoveReviewLinkResult | null,
  linkNests: string[],
  replaced?: MoveReplaced | null,
  operation: "move" | "copy" = "move",
): MoveAnswer {
  const review = links && moveLinkResultReview(links, operation);
  return {
    status: "complete",
    changeId: place.id,
    from: place.from,
    to: place.to,
    links: review?.links,
    ...unfixedLinks(review?.unfixed ?? [], linkNests),
    replaced: replacedAnswer(replaced, place.nestRoot),
  };
}

export function stoppedAnswer(place: MovePlace, replaced?: MoveReplaced | null): MoveAnswer {
  const { id, from, to, nestRoot } = place;
  const finish = `Call \`finish_transfer\` with this ID to complete ${replaced ? "the move" : "it"}.`;
  return {
    status: "stopped",
    id,
    from,
    to,
    replaced: replacedAnswer(replaced, nestRoot),
    message: sentences(
      unable(place),
      "the move stopped before it was complete.",
      replaced ? inTrash : false,
      finish,
    ),
  };
}

function leftBehind({ length }: string[]): string {
  if (length === 0) return "The copied files were removed.";
  return `${length === 1 ? "One copied file was" : "Some copied files were"} kept at the destination.`;
}

const keptFiles = (paths: string[], nestRoot: string) =>
  paths.length > 0 ? paths.map((path) => keptPathText(join(nestRoot, path))) : undefined;

export function rolledBackAnswer(
  place: MovePlace,
  keptPaths: string[],
  replaced?: MoveReplaced | null,
): MoveAnswer {
  const { id, from, to, nestRoot } = place;
  const one = keptPaths.length === 1;
  const next =
    keptPaths.length === 0
      ? "Preview the move again."
      : `Check the listed ${one ? "file" : "files"} before previewing the move again.`;
  const message = sentences(
    unable(place),
    "the move stopped while copying.",
    leftBehind(keptPaths),
    replaced ? inTrash : false,
    next,
  );
  return {
    status: "rolled-back",
    id,
    from,
    to,
    replaced: replacedAnswer(replaced, nestRoot),
    kept: keptFiles(keptPaths, nestRoot),
    message: `${message}\nIf it stops again, tell the user what happened.`,
  };
}

function copyRolledBackAnswer(
  { id, from, to, nestRoot }: MovePlace,
  keptPaths: string[],
): MoveAnswer {
  const next =
    keptPaths.length === 0
      ? "Tell the user the copy didn't finish."
      : `Tell the user which ${keptPaths.length === 1 ? "file was" : "files were"} kept.`;
  return {
    status: "rolled-back",
    id,
    from,
    to,
    kept: keptFiles(keptPaths, nestRoot),
    message: sentences("The copy stopped before it was complete.", leftBehind(keptPaths), next),
  };
}

const goesOn =
  "It continues even if this app closes. Call `run_move` again with this ID for the result.";

/** `one` names a single item when its kind is known. */
function progressText(progress: TransferProgressReport | null, one: "file" | "folder" | "item") {
  if (progress?.stage === "copying" && progress.entries.total > 0) {
    const { copied, total } = progress.entries;
    const items = plural(total, one, "files and folders");
    return `The move is still running. It has copied ${copied.toLocaleString("en")} of ${items}.`;
  }
  if (progress?.stage === "updating-links") {
    const { done, total } = progress.linkFiles;
    return sentences(
      "The move is still updating links.",
      total > 0 && `It has checked ${done.toLocaleString("en")} of ${plural(total, "file")}.`,
    );
  }
  return "The move is still running.";
}

export function runningAnswer(
  { id, from, to }: MovePlace,
  progress: TransferProgressReport | null,
  one: "file" | "folder" | "item" = "item",
): MoveAnswer {
  return { status: "running", id, from, to, message: `${progressText(progress, one)} ${goesOn}` };
}

/** The answer for a move this connection ran. */
export async function resultAnswer(
  place: MovePlace,
  plan: ContentTransferPlan,
  result: MoveResult,
): Promise<MoveAnswer> {
  const { replaced } = result;
  switch (result.status) {
    case "complete": {
      const nests = result.links?.skipped.map((file) => file.editNestRootPath) ?? [];
      return completeAnswer(place, result.links, nests, replaced);
    }
    case "blocked":
      return {
        status: "blocked",
        id: place.id,
        from: place.from,
        to: place.to,
        replaced: replacedAnswer(replaced, place.nestRoot),
        conflicts: await moveConflicts(result.conflicts, plan, "run"),
        message: sentences(
          unable(place),
          "something changed since the preview.",
          replaced ? inTrash : false,
          "Check `conflicts` and preview the move again.",
        ),
      };
    case "interrupted":
      return result.recovery === "required"
        ? stoppedAnswer(place, replaced)
        : rolledBackAnswer(place, result.keptPaths ?? [], replaced);
  }
}

/** `sourceNest` is null if the source Nest is unknown or unavailable. */
export function recordAnswer(
  id: string,
  { nestRoot, operation, record, replaced }: Extract<FoundTransfer, { state: "ended" }>,
  sourceNest: string | null,
): MoveAnswer {
  const { source } = record;
  const place: MovePlace = {
    id,
    nestRoot,
    from: source.scope === "nest" && sourceNest ? join(sourceNest, source.path) : undefined,
    to: join(nestRoot, record.targetPath),
  };
  if (record.outcome === "rolled-back")
    return operation === "copy"
      ? copyRolledBackAnswer(place, record.keptPaths)
      : rolledBackAnswer(place, record.keptPaths, replaced);
  if (record.outcome === "interrupted") return stoppedAnswer(place, replaced);
  const skipped = (record.links?.skipped ?? []).map((file) => ({
    editPath: file.path,
    reason: file.reason,
    links: null,
    nest: file.nest === "same" ? nestRoot : (sourceNest ?? ""),
  }));
  const links = record.links && { edited: record.links.edited, skipped };
  return completeAnswer(
    place,
    links,
    skipped.map(({ nest }) => nest),
    replaced,
    operation,
  );
}

export const placeOfPlan = (plan: ContentTransferPlan): MovePlace => ({
  id: plan.id,
  ...planPaths(plan),
  nestRoot: plan.nestRootPath ?? plan.targetRootPath,
});
