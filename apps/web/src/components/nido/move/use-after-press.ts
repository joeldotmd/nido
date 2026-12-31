import { useEffect, useRef, useState } from "react";

/**
 * Return `null` for a new value that arrives during a press. Keep an already visible value on
 * screen. Waiting until after the release prevents the same click from dismissing a new dialog.
 */
export function useAfterPress<T extends object>(value: T | null): T | null {
  const [shown, setShown] = useState(value);
  const latest = useRef(value);
  const held = useRef(false);
  useEffect(() => {
    let timer = 0;
    const onDown = () => {
      held.current = true;
      window.clearTimeout(timer);
    };
    // Let the click that follows the release finish before showing the dialog.
    const onEnd = () => {
      if (!held.current) return;
      held.current = false;
      timer = window.setTimeout(() => setShown(latest.current));
    };
    // If the pointer was released outside the window, the next move can be the first sign that the
    // press ended.
    const onMove = (event: PointerEvent) => {
      if (event.buttons === 0) onEnd();
    };
    const capture = { capture: true };
    window.addEventListener("pointerdown", onDown, capture);
    window.addEventListener("pointermove", onMove, capture);
    window.addEventListener("pointerup", onEnd, capture);
    window.addEventListener("pointercancel", onEnd, capture);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", onDown, capture);
      window.removeEventListener("pointermove", onMove, capture);
      window.removeEventListener("pointerup", onEnd, capture);
      window.removeEventListener("pointercancel", onEnd, capture);
    };
  }, []);
  useEffect(() => {
    latest.current = value;
    if (!held.current) setShown(value);
  }, [value]);
  return shown === value ? value : null;
}
