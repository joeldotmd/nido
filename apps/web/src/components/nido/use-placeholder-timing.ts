import { useEffect, useState } from "react";

/** A load this short never shows placeholders. */
export const SHOW_PLACEHOLDERS_AFTER_MS = 200;
/** Placeholders, once shown, stay at least this long, so they never just flash. */
export const HOLD_PLACEHOLDERS_MS = 300;

type Phase = "idle" | "waiting" | "holding" | "shown";

/**
 * Placeholders show after `SHOW_PLACEHOLDERS_AFTER_MS` of loading, then stay at least
 * `HOLD_PLACEHOLDERS_MS`. While `holding`, a part that's ready keeps its placeholder, so every part
 * swaps at once. Timers, not CSS delays: reduced motion sets every animation delay to 0.
 */
export function usePlaceholderTiming(loading: boolean): { shown: boolean; holding: boolean } {
  const [phase, setPhase] = useState<Phase>(loading ? "waiting" : "idle");

  // A new phase starts, or one ends, in the render that sees `loading` change.
  if (loading && phase === "idle") setPhase("waiting");
  if (!loading && (phase === "waiting" || phase === "shown")) setPhase("idle");

  useEffect(() => {
    if (phase !== "waiting" && phase !== "holding") return;
    const timer = setTimeout(
      () => setPhase(phase === "waiting" ? "holding" : "shown"),
      phase === "waiting" ? SHOW_PLACEHOLDERS_AFTER_MS : HOLD_PLACEHOLDERS_MS,
    );
    return () => clearTimeout(timer);
  }, [phase]);

  return { shown: phase === "holding" || phase === "shown", holding: phase === "holding" };
}
