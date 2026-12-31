import type { ItemSummary } from "@nido/core/content-contract";
import { useEffect, useMemo } from "react";

/** Delay before a closed folder opens under the pointer. */
export const DROP_OPEN_DELAY_MS = 500;

/** The destination under the pointer and how to expand it. */
export type DropSpot = {
  /** A folder, folder page, project, or the Nest root. */
  folder: ItemSummary;
  /** The closed folder to expand if the pointer stays here. */
  open?: { path: string; run(): void } | undefined;
};

/**
 * Pass the drop spot’s `open` value to `over` as the pointer moves. Staying on the same folder
 * keeps the 500ms timer running. Call `stop` when scrolling or ending the drag.
 */
export function useHoverOpen() {
  const hover = useMemo(() => {
    let opening: { path: string; timer: number } | null = null;
    const stop = () => {
      if (opening) window.clearTimeout(opening.timer);
      opening = null;
    };
    const over = (open: DropSpot["open"]) => {
      if (open?.path === opening?.path) return;
      stop();
      if (!open) return;
      const timer = window.setTimeout(() => {
        opening = null;
        open.run();
      }, DROP_OPEN_DELAY_MS);
      opening = { path: open.path, timer };
    };
    return { over, stop };
  }, []);
  useEffect(() => hover.stop, [hover]);
  return hover;
}
