import { useEffect } from "react";
import { useCommandShortcuts } from "../keyboard-shortcuts";
import type { SaveTarget } from "../save-queue";
import { saveNowWithHeld } from "./page-save-alerts";
import { pageSaveQueues } from "./use-page-saving";

/** Saves one shown Page at once, blocks Core refused included. */
function saveWithHeld(target: SaveTarget): void {
  const queue = pageSaveQueues.get(target);
  if (queue) saveNowWithHeld(queue);
}

/** The Pages shown now, by target, with how many views show each. */
const shown = new Map<string, { target: SaveTarget; views: number }>();

/**
 * Ctrl/⌘+S saves every Page shown, wherever the focus is, refused blocks included, instead of the
 * browser's Save Page. Only the first shown Page's key runs, so each Page notes itself here and
 * that one saves them all. Like other command keys, it doesn't run while a dialog is open.
 */
export function useSaveKey(
  { nestId, id, path }: SaveTarget,
  save: (target: SaveTarget) => void = saveWithHeld,
) {
  useEffect(() => {
    const key = JSON.stringify([nestId, id, path]);
    const page = shown.get(key) ?? { target: { nestId, id, path }, views: 0 };
    page.views++;
    shown.set(key, page);
    return () => {
      page.views--;
      if (page.views === 0) shown.delete(key);
    };
  }, [nestId, id, path]);
  useCommandShortcuts({
    "page.save": () => {
      for (const { target } of shown.values()) save(target);
    },
  });
}
