import { forgetReadings, markRead } from "@/api/readings";

/**
 * Start with the demo's `demo.0` label. Each title save advances the count. Other responses,
 * including creates, use the current count.
 */
let moves = 0;

const header = () => ({ "nido-move-count": `demo.${moves}` });

/** Advance the count and return the header for a title save. */
export function titleMoved(): { headers: Record<string, string> } {
  moves += 1;
  return { headers: header() };
}

/** Return the current move count header without advancing it. */
export function movesSoFar(): { headers: Record<string, string> } {
  return { headers: header() };
}

/** Mark `item` with the reading it would get from a response now. */
export function readNow<T extends object>(item: T): T {
  return markRead(item, `demo.${moves}`);
}

/** Reset the move count and readings between tests. */
export function forgetMoves(): void {
  moves = 0;
  forgetReadings();
}
