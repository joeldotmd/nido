import { useSyncExternalStore } from "react";

/**
 * Track moves separately for each Nest so the app doesn’t offer to finish a move it’s already
 * following.
 */
const moves = new Set<{ nestId: string; moveId: string }>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

/** Call the returned function when the move ends. */
export function followMove(nestId: string, moveId: string): () => void {
  const move = { nestId, moveId };
  moves.add(move);
  changed();
  return () => {
    if (moves.delete(move)) changed();
  };
}

/**
 * Return one move ID per line for moves this Nest is tracking during Undo, Redo, or a move of
 * several items.
 */
export function useMovesFollowed(nestId: string): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () =>
      [...moves]
        .filter((move) => move.nestId === nestId)
        .map((move) => move.moveId)
        .join("\n"),
  );
}
