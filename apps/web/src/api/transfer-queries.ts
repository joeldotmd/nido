import { useMutation, useQuery } from "@tanstack/react-query";
import type { MovePreview, UnfinishedTransfers } from "@nido/core/move-review";
import { apiGet, apiSend } from "./api-client";
import { isMovePreview, isMoveStarted, isUnfinishedTransfers } from "./api-guards";
import { nestPath } from "./content-queries";
import { MOVE_POLL_MS, moveKeys, movePath } from "./move-queries";

export type ListedTransfer = UnfinishedTransfers["transfers"][number];

/**
 * The moves and copies that didn't finish, read again every second while one is running. A run
 * started from this page reads them again too.
 */
export function useUnfinishedTransfers(nestId: string) {
  return useQuery({
    queryKey: moveKeys.transfers(nestId),
    queryFn: ({ signal }) =>
      apiGet(nestPath(nestId, "/transfers"), isUnfinishedTransfers, { signal }),
    refetchInterval: (query) =>
      query.state.status !== "error" &&
      query.state.data?.transfers.some((transfer) => transfer.running)
        ? MOVE_POLL_MS
        : false,
  });
}

/**
 * Finishes or cleans up an unfinished move or copy, as recovery decides. The API answers at once
 * and works in the background, so the caller reads the unfinished list again. Not retried.
 */
export function useFinishTransfer(nestId: string) {
  return useMutation({
    mutationFn: (id: string) =>
      apiSend(
        "POST",
        nestPath(nestId, `/transfers/${encodeURIComponent(id)}/recover`),
        {},
        isMoveStarted,
      ),
  });
}

/**
 * Read the result after a move or copy leaves the unfinished list. Return `null` if the lookup
 * fails, for example when the CLI ran the operation outside this API.
 */
export async function readMoveEnd(
  nestId: string,
  { id, operation }: ListedTransfer,
): Promise<MovePreview | null> {
  try {
    return await apiGet(movePath(nestId, id, operation === "copy"), isMovePreview);
  } catch {
    return null;
  }
}
