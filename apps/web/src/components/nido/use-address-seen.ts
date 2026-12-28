import type { ItemSummary } from "@nido/core/content-contract";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { apiGet } from "@/api/api-client";
import { isItemSummary } from "@/api/api-guards";
import { nestPath } from "@/api/content-queries";
import { isPathRefusal, readingOf } from "@/api/readings";
import { useWorkspace } from "./workspace-context";

/** The API run a reading comes from: everything before its last `.`. */
const runOf = (seen: string | null) =>
  seen === null ? null : seen.slice(0, seen.lastIndexOf("."));

/**
 * Return false only if the API rejects `kept` for `path`. Rethrow other errors so a failed lookup
 * leaves the preview address unchanged.
 */
async function stillTaken(nestId: string, path: string, kept: string, signal: AbortSignal) {
  try {
    await apiGet(nestPath(nestId, "/items/by-path", { path, seen: kept }), isItemSummary, {
      signal,
    });
    return true;
  } catch (error) {
    if (isPathRefusal(error)) return false;
    throw error;
  }
}

/**
 * Keep the first reading until the path, API run, `modifiedAt`, or `size` changes. Replace can
 * change the file at the same path, but a title edit elsewhere shouldn’t restart a video or reload
 * an image or PDF.
 *
 * Replace can put the new file on disk before the API records the replacement. When only the
 * reading changes, keep the old one unless the API rejects it. Viewers share one lookup per Nest,
 * path, and pair of readings so a late response can’t affect a different lookup.
 */
export function useAddressSeen(
  item: Pick<ItemSummary, "path" | "modifiedAt" | "size">,
): string | null {
  const { nest } = useWorkspace();
  const kept = useRef<{ file: string; seen: string | null } | null>(null);
  const seen = readingOf(item);
  const file = `${item.path}|${item.modifiedAt}|${item.size ?? ""}`;
  const now = kept.current;
  if (now === null || now.file !== file || runOf(now.seen) !== runOf(seen)) {
    kept.current = { file, seen };
  }
  const held = kept.current!.seen;
  const asking = held !== null && seen !== null && seen !== held;
  const check = useQuery({
    queryKey: ["address-check", nest.id, item.path, held, seen],
    queryFn: ({ signal }) => stillTaken(nest.id, item.path, held!, signal),
    enabled: asking,
    retry: false,
    staleTime: Infinity,
  });
  if (asking && check.data === false) kept.current = { file, seen };
  return kept.current!.seen;
}
