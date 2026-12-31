import type { UndoAnswer } from "@nido/core";
import { MOVE_PREVIEW_LIMIT, MOVE_PREVIEW_MAX_AGE_MS } from "./move-previews.js";

/** Tracks an undo in memory. Until `ended` is set, the API reports it as running. */
export type KeptUndo = {
  id: string;
  nestId: string;
  /** The current move ID, or `null` when no move is running. */
  moveId: string | null;
  ended?: {
    answer: UndoAnswer;
    /** The `nido-move-count` value when the undo completed. Failed undos have no value. */
    label?: string;
    at: number;
  };
};

export type KeptUndos = {
  start(nestId: string, id: string): KeptUndo;
  end(undo: KeptUndo, answer: UndoAnswer, label?: string): void;
  /** Returns `undefined` if the ID is unknown or belongs to a different Nest. */
  get(nestId: string, id: string): KeptUndo | undefined;
  /**
   * Returns true while the API remembers receiving this ID, even after the cached result expires.
   */
  arrived(id: string): boolean;
  /**
   * Reserve this ID so a late request can’t run after the API reports that it never arrived. Return
   * false if the ID already arrived or the client started waiting at or before API startup.
   */
  turnAway(id: string, waitedMs: number): boolean;
  /**
   * Reject late requests with this ID even when a restart makes it impossible to tell whether the
   * original request arrived.
   */
  close(id: string): void;
  isTurnedAway(id: string): boolean;
};

/** Apply this limit separately to IDs the API received and IDs it turned away. */
const REMEMBERED_IDS = 1000;

/**
 * Running undos stay in memory until they finish. The API keeps the 10 most recent results for up
 * to 1h and can still read completed undos from disk after a restart.
 */
export function createKeptUndos(now: () => number = Date.now): KeptUndos {
  const running = new Map<string, KeptUndo>();
  /** In the order they ended, oldest first. */
  const ended = new Map<string, KeptUndo>();
  const since = now();
  const arrivedIds = new Set<string>();
  const turnedAway = new Set<string>();

  function remember(ids: Set<string>, id: string) {
    ids.add(id);
    if (ids.size > REMEMBERED_IDS) ids.delete(ids.values().next().value!);
  }

  function dropOld() {
    for (const [id, undo] of ended) {
      const old = undo.ended !== undefined && now() - undo.ended.at >= MOVE_PREVIEW_MAX_AGE_MS;
      if (old || ended.size > MOVE_PREVIEW_LIMIT) ended.delete(id);
    }
  }

  return {
    start(nestId, id) {
      const undo: KeptUndo = { id, nestId, moveId: null };
      // Recovery reuses the undo ID. Don’t return the old result while it runs.
      ended.delete(id);
      running.set(id, undo);
      remember(arrivedIds, id);
      return undo;
    },
    end(undo, answer, label) {
      undo.ended = { answer, label, at: now() };
      running.delete(undo.id);
      ended.set(undo.id, undo);
      dropOld();
    },
    get(nestId, id) {
      dropOld();
      const undo = running.get(id) ?? ended.get(id);
      return undo?.nestId === nestId ? undo : undefined;
    },
    arrived: (id) => arrivedIds.has(id),
    turnAway(id, waitedMs) {
      if (arrivedIds.has(id) || now() - since <= waitedMs) return false;
      remember(turnedAway, id);
      return true;
    },
    close(id) {
      if (!arrivedIds.has(id)) remember(turnedAway, id);
    },
    isTurnedAway: (id) => turnedAway.has(id),
  };
}
