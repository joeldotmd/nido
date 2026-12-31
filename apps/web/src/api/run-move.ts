import type { MovePreview } from "@nido/core/move-review";
import { followMove } from "./followed-moves";
import { MOVE_POLL_MS, readMove, runMove, startMove, type MoveRequest } from "./move-queries";
import { FIRST_POLL_MS, unreachable, wait } from "./undo-queries";

/**
 * `answer` is the result Core returned. `error` means a request failed before we could get that
 * result.
 */
export type MoveEnd =
  | { state: "answered"; answer: MovePreview }
  | { state: "error"; error: unknown }
  // We sent the request to run the move but couldn’t confirm the result.
  | { state: "unknown" };

/** Read the move until `isDone`. If the connection drops, keep trying until it’s back. */
async function readUntil(
  nestId: string,
  id: string,
  copy: boolean,
  isDone: (answer: MovePreview) => boolean,
) {
  const startedAt = Date.now();
  for (;;) {
    try {
      const answer = await readMove(nestId, id, copy);
      if (isDone(answer)) return answer;
    } catch (error) {
      if (!unreachable(error)) throw error;
    }
    await wait(Date.now() - startedAt < MOVE_POLL_MS ? FIRST_POLL_MS : MOVE_POLL_MS);
  }
}

/**
 * Check a move or copy, run it if Core allows it, and follow it to the end. It runs outside React so
 * closing the view doesn’t interrupt it. `onRun` receives the final path before the move starts.
 */
export async function moveToEnd(
  nestId: string,
  move: MoveRequest,
  onRun: (to: string) => void,
  copy = false,
): Promise<MoveEnd> {
  let stop = () => {};
  let mayHaveRun = false;
  try {
    const { id } = await startMove(nestId, move, copy);
    stop = followMove(nestId, id);
    const checked = await readUntil(nestId, id, copy, (answer) => answer.state !== "planning");
    if (checked.state !== "ready") return { state: "answered", answer: checked };
    onRun(checked.to);
    let lost: unknown = null;
    try {
      await runMove(nestId, id, copy);
    } catch (error) {
      if (!unreachable(error)) throw error;
      lost = error;
    }
    mayHaveRun = true;
    const answer = await readUntil(nestId, id, copy, ({ state }) => state !== "running");
    // If the move is still `ready` after we reconnect, it never started.
    if (answer.state === "ready") return { state: "error", error: lost };
    return { state: "answered", answer };
  } catch (error) {
    return mayHaveRun ? { state: "unknown" } : { state: "error", error };
  } finally {
    stop();
  }
}
