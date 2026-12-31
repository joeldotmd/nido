import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import type { MovePreview } from "@nido/core/move-review";
import { apiGet, apiSend } from "./api-client";
import { isMovePreview, isMoveStarted } from "./api-guards";
import { nestPath } from "./content-queries";
import { readAgain } from "./read-again";
import { seenField, withFreshPaths, type SeenPath } from "./readings";

/** How often a move still being planned or run is read again, in milliseconds. */
export const MOVE_POLL_MS = 1000;

/** Under the Nest, like its content, but never marked stale by a change to its files. */
export const moveKeys = {
  move: (nestId: string, id: string) => ["nest", nestId, "move", id] as const,
  /** The Nest's moves and copies that didn't finish. */
  transfers: (nestId: string) => ["nest", nestId, "transfers"] as const,
} satisfies Record<string, (...args: never[]) => QueryKey>;

/**
 * Moves and copies use the same request and response formats under separate routes, `/moves` and
 * `/copies`.
 */
const transfersPath = (nestId: string, copy: boolean) =>
  nestPath(nestId, copy ? "/copies" : "/moves");
export const movePath = (nestId: string, id: string, copy: boolean, route = "") =>
  `${transfersPath(nestId, copy)}/${encodeURIComponent(id)}${route}`;

/** What a move does when `to`'s name is taken. Without one, its preview is blocked. */
export type MoveIfTaken = "keep-both" | "replace";

/** The selected folder with its reading and the name the user entered. */
export type MoveTo = { folder: SeenPath; name: string };

/** The item to move, where it goes, and the answer to a taken name, if there is one. */
export type MoveRequest = { from: SeenPath; to: MoveTo; ifTaken?: MoveIfTaken };

/**
 * Send the source and destination folder with their own readings. If the API rejects a path, refresh
 * both paths for the next attempt and keep the name the user entered.
 */
export const startMove = (nestId: string, { from, to, ifTaken }: MoveRequest, copy = false) =>
  withFreshPaths(nestId, [from, to.folder], readAgain, ([source, folder]) =>
    apiSend(
      "POST",
      transfersPath(nestId, copy),
      {
        from: source!.path,
        ...seenField(source!, "fromSeen"),
        to: folder!.path === "." ? to.name : `${folder!.path}/${to.name}`,
        ...seenField(folder!, "toSeen"),
        ifTaken,
      },
      isMoveStarted,
    ),
  );

export const runMove = (nestId: string, id: string, copy = false) =>
  apiSend("POST", movePath(nestId, id, copy, "/run"), { confirmed: true }, isMoveStarted);

export const readMove = (nestId: string, id: string, copy = false) =>
  apiGet(movePath(nestId, id, copy), isMovePreview);

/**
 * `from` and `to` are paths from the Nest's top, and `ifTaken` is the owner's answer to a taken
 * name. Each request starts a preview of its own, planned in the background, so it's not retried.
 */
export function useStartMove(nestId: string, copy = false) {
  return useMutation({ mutationFn: (move: MoveRequest) => startMove(nestId, move, copy) });
}

/**
 * The API answers at once and moves in the background, so the preview is read again and followed
 * until the move ends. Not retried.
 */
export function useRunMove(nestId: string, copy = false) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => runMove(nestId, id, copy),
    // From the API's 202 on, the preview never reads `ready` again. Read it and the unfinished list
    // again at once, so the toast follows the move and a move that stops partway shows without a
    // reload.
    onSuccess: ({ id }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: moveKeys.move(nestId, id), exact: true }),
        client.invalidateQueries({ queryKey: moveKeys.transfers(nestId), exact: true }),
      ]),
  });
}

const settled = (preview: MovePreview | undefined) =>
  preview !== undefined && preview.state !== "planning" && preview.state !== "running";

/**
 * Read again every second until the move settles or a read fails. After a lost connection, active
 * queries load again once it's back.
 */
export function useMovePreview(nestId: string, id: string | null, copy = false) {
  return useQuery({
    queryKey: moveKeys.move(nestId, id ?? ""),
    queryFn: ({ signal }) => apiGet(movePath(nestId, id ?? "", copy), isMovePreview, { signal }),
    enabled: id !== null,
    refetchInterval: (query) =>
      query.state.status === "error" || settled(query.state.data) ? false : MOVE_POLL_MS,
  });
}
