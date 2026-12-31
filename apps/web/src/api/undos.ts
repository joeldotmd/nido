import type { UndoAnswer, UndoBody, UndoStarted } from "@nido/core/content-contract";
import { isRecord } from "@nido/ui";
import { apiGet, apiSend } from "./api-client";
import { isString } from "./api-guards";
import { nestPath } from "./content-queries";

const isUndoStarted = (value: unknown): value is UndoStarted =>
  isRecord(value) && isString(value.id);

/** Validate the undo response fields the Web app uses. */
export function isUndoAnswer(value: unknown): value is UndoAnswer {
  if (!isRecord(value) || !isString(value.id)) return false;
  if (value.state === "failed") return isRecord(value.error) && isString(value.error.code);
  if (value.state !== "complete") return value.state === "running";
  return (
    Array.isArray(value.steps) &&
    value.steps.every(
      (step) =>
        isRecord(step) &&
        isString(step.action) &&
        (step.action !== "move-blocks" || (Array.isArray(step.kept) && step.kept.every(isString))),
    )
  );
}

const CHECK_EVERY_MS = 300;

/** Start the undo and poll until it succeeds or fails. */
export async function undoChange(
  nestId: string,
  changeId: string,
): Promise<Exclude<UndoAnswer, { state: "running" }>> {
  const body: UndoBody = { changeId };
  const { id } = await apiSend("POST", nestPath(nestId, "/undos"), body, isUndoStarted);
  for (;;) {
    const answer = await apiGet(nestPath(nestId, `/undos/${encodeURIComponent(id)}`), isUndoAnswer);
    if (answer.state !== "running") return answer;
    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
  }
}
