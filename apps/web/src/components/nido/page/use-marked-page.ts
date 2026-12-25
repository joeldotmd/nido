import type { ItemSummary } from "@nido/core/content-contract";
import { useEffect, useState } from "react";

/** Pages found by a Page search, and the letters they answer: "" before a letter. */
export type PagesFound = { query: string; pages: readonly ItemSummary[] };

/**
 * The marked row of a Page search: the first Page until the arrow keys or pointing move it. The
 * mark stays on its Page when the same letters are read again and goes back to the first for new
 * letters. `pick` pressed while the Pages shown answer older letters waits for those of `query`,
 * then takes their first, or nothing if none match.
 */
export function useMarkedPage(
  found: PagesFound | null,
  query: string,
  onPick: (page: ItemSummary) => void,
) {
  const [marked, setMarked] = useState<{ query: string; path: string } | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const pages = found?.pages ?? [];
  const at =
    found !== null && marked?.query === found.query
      ? pages.findIndex((page) => page.path === marked.path)
      : -1;
  const row = pages.length === 0 ? -1 : Math.max(at, 0);
  const current = found !== null && found.query === query;

  const mark = (index: number) => {
    const page = pages[index];
    if (found !== null && page !== undefined) setMarked({ query: found.query, path: page.path });
  };
  const move = (step: 1 | -1) => {
    if (row >= 0) mark((row + step + pages.length) % pages.length);
  };
  const pick = () => {
    if (!current) {
      setWaiting(query);
      return;
    }
    const page = pages[row];
    if (page !== undefined) onPick(page);
  };

  // A pick waiting for the Pages of its letters; other letters typed meanwhile drop it.
  useEffect(() => {
    if (waiting === null) return;
    if (waiting !== query) {
      setWaiting(null);
    } else if (current) {
      setWaiting(null);
      const page = pages[row];
      if (page !== undefined) onPick(page);
    }
  });

  return { row, mark, move, pick };
}
