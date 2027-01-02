import type { ContentTransferPlan, moveAction } from "@nido/core";
import type { z } from "zod";
import type { RunningChange } from "./change-process.js";

const PREVIEW_LIMIT = 10;
const PREVIEW_MAX_AGE_MS = 60 * 60_000;

export type KeptPreview = {
  /** Keep the full plan on the server so apps never see file hashes. */
  plan: ContentTransferPlan;
  /** Time of the last addition or renewal. */
  keptAt: number;
  /** Retain the result after the move ends so repeated calls can reuse it. */
  run?: RunningChange<z.output<typeof moveAction.output>>;
};

export type MovePreviews = {
  add: (plan: ContentTransferPlan) => void;
  get: (id: string) => KeptPreview | undefined;
  /** Reset the preview's age when the move ends so callers can retrieve the result. */
  renew: (id: string) => void;
};

/**
 * Keeps one connection's newest previews in memory. Old ones are safe to run because Core checks
 * every file again. A running move never expires.
 */
export function createMovePreviews(now: () => number = Date.now): MovePreviews {
  // Reinsert renewed previews so the oldest entry stays first.
  const kept = new Map<string, KeptPreview>();
  const isRunning = ({ run }: KeptPreview) => run !== undefined && run.end === undefined;

  function dropOld() {
    for (const [id, preview] of kept) {
      const tooOld = now() - preview.keptAt >= PREVIEW_MAX_AGE_MS;
      if (!isRunning(preview) && (tooOld || kept.size > PREVIEW_LIMIT)) kept.delete(id);
    }
  }

  function keep(preview: KeptPreview) {
    kept.delete(preview.plan.id);
    kept.set(preview.plan.id, { ...preview, keptAt: now() });
    dropOld();
  }

  return {
    add: (plan) => keep({ plan, keptAt: now() }),
    get(id) {
      dropOld();
      return kept.get(id);
    },
    renew(id) {
      const preview = kept.get(id);
      if (preview) keep(preview);
    },
  };
}
