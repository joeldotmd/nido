import type { MovePreview } from "@nido/core/move-review";
import { followMove } from "./followed-moves";
import { MOVE_POLL_MS, readMove, runMove, startMove, type MoveRequest } from "./move-queries";
import { FIRST_POLL_MS, unreachable, wait } from "./undo-queries";

/** `answer` is Core's last word on the move. `error` means a request failed before the move ran. */
export type MoveEnd =
  { state: "answered"; answer: MovePreview } | { state: "error"; error: unknown };

/** Read the move until `isDone`. If the connection drops, keep trying until it’s back. */
async function readUntil(nestId: string, id: string, isDone: (answer: MovePreview) => boolean) {
  const startedAt = Date.now();
  for (;;) {
    try {
      const answer = await readMove(nestId, id);
      if (isDone(answer)) return answer;
    } catch (error) {
      if (!unreachable(error)) throw error;
    }
    await wait(Date.now() - startedAt < MOVE_POLL_MS ? FIRST_POLL_MS : MOVE_POLL_MS);
  }
}

/**
 * Check a move, run it if Core allows it, and follow it to the end. It runs outside React so
 * closing the view doesn’t interrupt it. `onRun` receives the final path before the move starts.
 */
export async function moveToEnd(
  nestId: string,
  move: MoveRequest,
  onRun: (to: string) => void,
): Promise<MoveEnd> {
  let stop = () => {};
  try {
    const { id } = await startMove(nestId, move);
    stop = followMove(nestId, id);
    const checked = await readUntil(nestId, id, (answer) => answer.state !== "planning");
    if (checked.state !== "ready") return { state: "answered", answer: checked };
    onRun(checked.to);
    let lost: unknown = null;
    try {
      await runMove(nestId, id);
    } catch (error) {
      if (!unreachable(error)) throw error;
      lost = error;
    }
    const answer = await readUntil(nestId, id, ({ state }) => state !== "running");
    // Still ready after a lost request: it never arrived, so nothing moved.
    if (answer.state === "ready") return { state: "error", error: lost };
    return { state: "answered", answer };
  } catch (error) {
    return { state: "error", error };
  } finally {
    stop();
  }
}
