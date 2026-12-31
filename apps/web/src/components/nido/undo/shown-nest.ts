import { useEffect } from "react";

// Toasts persist across Nests. Track the Nest open at the time of the click so the result doesn’t
// appear in another Nest.

let shown: string | null = null;
const onLeave = new Set<() => void>();

/** Track `nestId` as the current Nest until this view unmounts or the ID changes. */
export function useShownNest(nestId: string) {
  useEffect(() => {
    shown = nestId;
    return () => {
      shown = null;
      for (const leave of onLeave) leave();
    };
  }, [nestId]);
}

/** Whether this Nest is currently open in the window. */
export const isNestShown = (nestId: string) => shown === nestId;

/**
 * Call `leave` when the user leaves the current Nest. `isShown` checks whether that Nest is open,
 * and `stop` removes the listener.
 */
export function followShownNest(leave: () => void) {
  const from = shown;
  onLeave.add(leave);
  return { isShown: () => shown === from, stop: () => void onLeave.delete(leave) };
}
