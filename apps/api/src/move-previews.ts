import type {
  ContentTransferExecutionResult,
  ContentTransferOperation,
  ContentTransferPlan,
} from "@nido/core";

/** How many previews the API keeps, newest first, and for how long. */
export const MOVE_PREVIEW_LIMIT = 10;
export const MOVE_PREVIEW_MAX_AGE_MS = 60 * 60 * 1000;

/** A previewed move the API ran: running until Core gives its result or throws. */
export type MoveRun = {
  result?: ContentTransferExecutionResult;
  /** What the run threw, when it did. */
  error?: unknown;
  /** Keep the reading from when the move finished so later requests get the same label. */
  label?: string;
};

/** A preview the API keeps: its Nest, its paths, and Core's plan once it's made. */
export type KeptMovePreview = {
  id: string;
  /** Move and copy routes return 404 for previews of the other operation. */
  operation: ContentTransferOperation;
  nestId: string;
  from: string;
  to: string;
  /** When it was added, or when its run ended. */
  keptAt: number;
  /** Core's plan, once made. The run takes it from here, so a client never sends one. */
  plan?: ContentTransferPlan;
  /** What the plan threw, when it did. */
  error?: unknown;
  /** Set once it's run, which happens once. */
  run?: MoveRun;
  /**
   * Use the reading from the start of the final planning attempt to check both paths before the
   * move runs.
   */
  reading?: string;
  /**
   * If both paths resolve to the same place, the move is complete. Keep the reading for that
   * result.
   */
  done?: { label: string };
};

export type MovePreviews = {
  add(preview: Omit<KeptMovePreview, "keptAt">): KeptMovePreview;
  /** The Nest's preview with this ID, or undefined when it's another Nest's, unknown or expired. */
  get(nestId: string, id: string): KeptMovePreview | undefined;
  /** Keeps a preview whose run just ended as if it were new, so its result can still be read. */
  renew(preview: KeptMovePreview): void;
  clear(): void;
};

export function isRunning(preview: KeptMovePreview): boolean {
  return (
    preview.run !== undefined && preview.run.result === undefined && preview.run.error === undefined
  );
}

/**
 * The API keeps previews only in memory, so a restart loses them. It retains the newest
 * `MOVE_PREVIEW_LIMIT` for `MOVE_PREVIEW_MAX_AGE_MS` to bound memory use for large plans. Even old
 * previews are safe to run because Core rechecks every file. Running moves never expire, and the
 * retention period starts over when a move ends.
 */
export function createMovePreviews(now: () => number = Date.now): MovePreviews {
  // Insertion order is the order they were kept in, so the first entry is the oldest.
  const kept = new Map<string, KeptMovePreview>();

  function dropOld() {
    for (const [id, preview] of kept) {
      if (isRunning(preview)) continue;
      if (now() - preview.keptAt < MOVE_PREVIEW_MAX_AGE_MS) break;
      kept.delete(id);
    }
    for (const [id, preview] of kept) {
      if (kept.size <= MOVE_PREVIEW_LIMIT) break;
      if (!isRunning(preview)) kept.delete(id);
    }
  }

  function keep(preview: KeptMovePreview) {
    preview.keptAt = now();
    kept.delete(preview.id);
    kept.set(preview.id, preview);
    dropOld();
  }

  return {
    add(preview) {
      const added = { ...preview, keptAt: 0 };
      keep(added);
      return added;
    },
    get(nestId, id) {
      dropOld();
      const preview = kept.get(id);
      return preview?.nestId === nestId ? preview : undefined;
    },
    renew(preview) {
      if (kept.get(preview.id) === preview) keep(preview);
    },
    clear() {
      kept.clear();
    },
  };
}
