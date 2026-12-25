import { useCallback, useEffect, useRef, useState } from "react";

/** What keeps the controls showing while it lasts. */
export type IdleHold = "hover" | "focus" | "menu" | "gesture";

/**
 * Whether floating controls show. They hide after `delayMs` without input (`poke`), but not while
 * anything holds them (`hold`): hover, focus, an open menu or a gesture. `toggle` shows or hides
 * them at once, as a tap on the file does. Disabled, they always show.
 */
export function useIdleControls({ enabled, delayMs }: { enabled: boolean; delayMs: number }) {
  const [idle, setIdle] = useState(false);
  const holds = useRef(new Set<IdleHold>());
  const timer = useRef<number | undefined>(undefined);

  const schedule = useCallback(() => {
    window.clearTimeout(timer.current);
    if (!enabled || holds.current.size > 0) return;
    timer.current = window.setTimeout(() => setIdle(true), delayMs);
  }, [enabled, delayMs]);

  const poke = useCallback(() => {
    setIdle(false);
    schedule();
  }, [schedule]);

  const hold = useCallback(
    (reason: IdleHold, on: boolean) => {
      if (on) {
        holds.current.add(reason);
        setIdle(false);
      } else {
        holds.current.delete(reason);
      }
      schedule();
    },
    [schedule],
  );

  const toggle = useCallback(() => {
    if (idle) {
      poke();
    } else if (enabled && holds.current.size === 0) {
      window.clearTimeout(timer.current);
      setIdle(true);
    }
  }, [enabled, idle, poke]);

  useEffect(() => {
    schedule();
    return () => window.clearTimeout(timer.current);
  }, [schedule]);

  return { shown: !enabled || !idle, poke, hold, toggle };
}
