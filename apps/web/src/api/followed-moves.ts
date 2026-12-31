import { useSyncExternalStore } from "react";

/** Track moves by Nest while the app follows them so they don’t appear as unfinished moves. */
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

/** Returns one move ID per line for undos and group moves running in this Nest. */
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
