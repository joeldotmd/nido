import { posix } from "node:path";
import type { NestTurn } from "./nest-turn-types.js";

/** A change that's running, or waiting for its turn. */
export type QueuedNestTurn = { turn: NestTurn; running: boolean };

/**
 * Map each waiting change to the change blocking it, or null if it can start.
 * Pass requests in arrival order with paths normalized by `cleanNestTurn`.
 *
 * Later saves can pass a move only while it waits for an upload.
 */
export function nestTurnWaits<Queued extends QueuedNestTurn>(
  queued: readonly Queued[],
): Map<Queued, Queued | null> {
  const waits = new Map<Queued, Queued | null>();
  const busy = queued.filter((other) => other.running);
  const movesWaiting: Queued[] = [];
  // Once a move clears its upload checks, later saves must wait so they can't delay it
  // indefinitely.
  let moveAhead: Queued | undefined;
  for (const waiting of queued) {
    if (waiting.running) continue;
    const { turn } = waiting;
    let ahead: Queued | undefined;
    if (turn.kind === "alone") {
      ahead = busy.find(
        ({ turn: other }) => other.kind === "receive" && nestTurnAffects(turn.paths, other.folder),
      );
      if (!ahead) {
        ahead = moveAhead ?? busy.find((other) => other.turn.kind !== "receive");
        moveAhead ??= waiting;
      }
      movesWaiting.push(waiting);
    } else if (turn.kind === "together") {
      ahead = moveAhead ?? busy.find((other) => other.turn.kind === "alone");
    } else {
      ahead = [...busy, ...movesWaiting].find(
        ({ turn: other }) => other.kind === "alone" && nestTurnAffects(other.paths, turn.folder),
      );
    }
    waits.set(waiting, ahead ?? null);
    if (!ahead) busy.push(waiting);
  }
  return waits;
}

/** Normalize paths before comparing moves with upload destinations. */
export function cleanNestTurn(turn: NestTurn): NestTurn {
  if (turn.kind === "alone") return { kind: "alone", paths: turn.paths?.map(clean) };
  if (turn.kind === "receive") return { kind: "receive", folder: clean(turn.folder) };
  return turn;
}

/**
 * Normalize a Nest-relative path to use forward slashes and no trailing slash. Use `.` for the
 * root.
 */
function clean(path: string): string {
  const normal = posix.normalize(path.replaceAll("\\", "/")).replace(/\/+$/u, "");
  return normal === "" ? "." : normal;
}

/**
 * Check whether the move affects `folder` or an ancestor. Missing paths mean any folder could be
 * affected.
 */
export function nestTurnAffects(paths: readonly string[] | undefined, folder: string): boolean {
  if (paths === undefined) return true;
  return paths.some((path) => path === "." || folder === path || folder.startsWith(`${path}/`));
}
