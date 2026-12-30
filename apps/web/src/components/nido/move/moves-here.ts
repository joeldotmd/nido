/** A move run from this page, so the open item's own move toast can stay out of the way. */
export type Moved = { from: string; to: string };

// Each move run from here. One is forgotten once the shown item is found moved by it, or once it
// stops; the others are a few strings each, kept until the page reloads. Keep these records outside
// the Nest view because an undo can outlast it.
const moves: (Moved & { nestId: string })[] = [];

/** Whether going from `from` to `to` is what `run` did to the item it moved or to one inside it. */
function afterRun(run: Moved, from: string, to: string): boolean {
  if (from === run.from) return to === run.to;
  return from.startsWith(`${run.from}/`) && to === run.to + from.slice(run.from.length);
}

/** Record the move before sending the request. Call the returned function if the move stops. */
export function noteMove(nestId: string, { from, to }: Moved): () => void {
  const run = { nestId, from, to };
  moves.push(run);
  return () => {
    const index = moves.indexOf(run);
    if (index !== -1) moves.splice(index, 1);
  };
}

/**
 * Checks whether a recorded move explains the open item’s path change and removes the first match.
 */
export function movedHere(nestId: string, from: string, to: string): boolean {
  const index = moves.findIndex((run) => run.nestId === nestId && afterRun(run, from, to));
  if (index === -1) return false;
  moves.splice(index, 1);
  return true;
}
