import {
  CancelledError,
  type FetchQueryOptions,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { ApiError, apiGetLabelled } from "./api-client";
import { isItemDetails, isItemSummary } from "./api-guards";
import { nestPath } from "./content-queries";
import { isPathRefusal, markRead, seenField, type SeenPath } from "./readings";

/** Maximum number of read attempts, including the first. */
const MOST_READS = 5;

/**
 * Read the latest data before saving. Saving a title anywhere in the Nest cancels pending reads, so
 * retry canceled requests.
 */
export async function fetchNow<Data, Key extends QueryKey>(
  client: QueryClient,
  query: FetchQueryOptions<Data, Error, Data, Key>,
): Promise<Data> {
  for (let reads = 1; ; reads += 1) {
    try {
      return await client.fetchQuery({ ...query, staleTime: 0 });
    } catch (error) {
      if (!(error instanceof CancelledError) || reads >= MOST_READS) throw error;
    }
  }
}

/**
 * Look up the item by ID when possible. Stop on a 404 because another item may now occupy the old
 * path. Without an ID, send the path and its reading so the API can check for moves.
 */
export async function whereNow(nestId: string, at: SeenPath): Promise<SeenPath> {
  if (at.path === ".") return { path: ".", seen: null, id: null };
  if (!at.id) return byPath(nestId, at.path, seenField(at));
  try {
    const { body, label } = await apiGetLabelled(
      `/v1/items/${encodeURIComponent(at.id)}`,
      isItemDetails,
    );
    markRead(body, label);
    return { path: body.summary.path, seen: label, id: at.id };
  } catch (error) {
    if (!(error instanceof ApiError) || error.kind !== "not-found") throw error;
    const message = "This item is no longer available.";
    throw new ApiError("not-found", 404, { code: "item-gone", message }, message);
  }
}

/** For an item without an ID, retry by path alone if the API rejects a stale reading. */
export async function readAgain(nestId: string, at: SeenPath): Promise<SeenPath> {
  try {
    return await whereNow(nestId, at);
  } catch (error) {
    if (at.id || !isPathRefusal(error) || error.code !== "reading-stale") throw error;
    return byPath(nestId, at.path, {});
  }
}

async function byPath(nestId: string, path: string, seen: Record<string, string>) {
  const { body, label } = await apiGetLabelled(
    nestPath(nestId, "/items/by-path", { path, ...seen }),
    isItemSummary,
  );
  markRead(body, label);
  return { path: body.path, seen: label, id: body.id };
}
