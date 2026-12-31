import type { BlockRun, MoveBlocksAnswer, MoveBlocksBody } from "@nido/core/content-contract";
import { isRecord } from "@nido/ui";
import { apiSend } from "./api-client";
import { isString } from "./api-guards";
import { nestPath } from "./content-queries";
import { readAgain } from "./read-again";
import { seenField, withFreshPaths, type SeenPath } from "./readings";

const isWrittenPages = (value: unknown) =>
  Array.isArray(value) &&
  value.every((page) => isRecord(page) && isString(page.path) && isString(page.revision));

/** Validate the fields the Web app uses for each move result. */
export function isMoveBlocksAnswer(value: unknown): value is MoveBlocksAnswer {
  if (!isRecord(value)) return false;
  switch (value.status) {
    case "moved":
      return (value.changeId === null || isString(value.changeId)) && isWrittenPages(value.targets);
    case "in-both":
      return isWrittenPages(value.targets);
    case "changed-again":
    case "read-only":
    case "not-permitted":
      return value.page === "source" || value.page === "target";
    case "source-changed":
    case "no-such-blocks":
    case "same-page":
    case "cant-add":
    case "cant-remove":
      return true;
    default:
      return false;
  }
}

/** These HTTP statuses all include a move result in the response body. */
const ANSWER_STATUSES = [200, 403, 409, 422];

/**
 * Move the selected blocks at `revision` to the end of a page or into one new page in a folder.
 * Send the request only once.
 */
export function moveBlocks(
  nestId: string,
  { from, to }: { from: SeenPath; to: SeenPath },
  { revision, blocks, asNewPage }: { revision: string; blocks: BlockRun; asNewPage: boolean },
): Promise<MoveBlocksAnswer> {
  return withFreshPaths(nestId, [from, to], readAgain, ([source, target]) => {
    const body: MoveBlocksBody = {
      path: source!.path,
      ...seenField(source!),
      revision,
      blocks,
      target: target!.path,
      ...seenField(target!, "targetSeen"),
      newPages: asNewPage ? "one" : undefined,
    };
    return apiSend(
      "POST",
      nestPath(nestId, "/items/document/move-blocks"),
      body,
      isMoveBlocksAnswer,
      { answers: ANSWER_STATUSES },
    );
  });
}
