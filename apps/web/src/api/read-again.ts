import { ApiError, apiGetLabelled } from "./api-client";
import { isItemDetails, isItemSummary } from "./api-guards";
import { nestPath } from "./content-queries";
import { isPathRefusal, markRead, seenField, type SeenPath } from "./readings";

/**
 * Look up the item by ID when possible so a replacement can’t take its place. A 404 ends the
 * lookup. Without an ID, try the path with its reading first. If the reading is stale, look up the
 * path without it.
 */
export async function readAgain(nestId: string, at: SeenPath): Promise<SeenPath> {
  if (at.path === ".") return { path: ".", seen: null, id: null };
  if (at.id) {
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
  const byPath = (seen: Record<string, string>) =>
    apiGetLabelled(nestPath(nestId, "/items/by-path", { path: at.path, ...seen }), isItemSummary);
  let answer;
  try {
    answer = await byPath(seenField(at));
  } catch (error) {
    if (!isPathRefusal(error) || error.code !== "reading-stale") throw error;
    answer = await byPath({});
  }
  markRead(answer.body, answer.label);
  return { path: answer.body.path, seen: answer.label, id: answer.body.id };
}
