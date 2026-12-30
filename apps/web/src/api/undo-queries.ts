import { useSyncExternalStore } from "react";
import type { UndoCause, UndoPlaces } from "@nido/core/content-contract";
import { ApiError, apiGet, apiSend } from "./api-client";
import { apiConnection } from "./api-connection";
import { isMoveStarted, isUndoAnswer, isUndoPlaces } from "./api-guards";
import { nestPath } from "./content-queries";
import { MOVE_POLL_MS } from "./move-queries";

/** Poll every 200ms until 1s has elapsed, then use the move polling interval. */
const FIRST_POLL_MS = 200;

/**
 * `not-received` means the server confirmed the request never arrived. With `unconfirmed`, the
 * change may have taken effect. `places` can tell us where the item is even when the server can’t
 * confirm the result.
 */
export type UndoEnd =
  | { state: "complete"; id: string }
  | {
      state: "failed";
      error: { code: string; message?: string; cause?: UndoCause; damagedFile?: string };
      places?: UndoPlaces;
    }
  | { state: "not-received" }
  | { state: "unconfirmed"; places?: UndoPlaces };

/**
 * Use `dropped` for a connection lost during this undo. Use `unreachable` when the server was
 * already unavailable or the cause is unclear.
 */
export type UndoContact = "live" | "dropped" | "unreachable";

const unreachable = (error: unknown) => error instanceof ApiError && error.kind === "unreachable";
/**
 * A network failure leaves the request without an HTTP status. A proxy can return 502, 503, or 504
 * even when the connection to the proxy is fine.
 */
const noAnswer = (error: unknown) =>
  error instanceof ApiError && error.kind === "unreachable" && error.status === null;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Track moves by Nest until the undo finishes so they don’t appear as unfinished moves. */
const undoMoves = new Set<{ nestId: string; moveId: string }>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

/** Returns one move ID per line for undos running in this Nest. */
export function useUndoMoves(nestId: string): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () =>
      [...undoMoves]
        .filter((move) => move.nestId === nestId)
        .map((move) => move.moveId)
        .join("\n"),
  );
}

/**
 * Core expects a UUIDv7. `crypto.randomUUID()` produces a UUIDv4 and requires a secure context,
 * which a local network address over HTTP may lack.
 */
function newUndoId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let time = Date.now();
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [8, 12, 16, 20, 32].map((end, at, ends) => hex.slice(ends[at - 1] ?? 0, end)).join("-");
}

/**
 * Send the undo once with a client-generated ID and poll that ID even if the first response is
 * lost. Report connection changes through `onContact` and keep polling outside React so closing the
 * view doesn’t interrupt the check.
 */
export async function runUndo(
  nestId: string,
  changeId: string,
  onContact: (contact: UndoContact) => void = () => {},
): Promise<UndoEnd> {
  const id = newUndoId();
  const startedAt = Date.now();
  // Check before sending so an existing outage doesn’t look like a new disconnect.
  const wasReachable = apiConnection.getState() !== "unreachable";
  let contact: UndoContact = "live";
  const setContact = (next: UndoContact) => {
    if (next === contact) return;
    contact = next;
    onContact(next);
  };
  const lose = (error: unknown, dropped: boolean) => {
    if (contact === "live") setContact(dropped && noAnswer(error) ? "dropped" : "unreachable");
  };
  let answered = true;
  try {
    await apiSend("POST", nestPath(nestId, "/undos"), { changeId, id }, isMoveStarted);
  } catch (error) {
    if (error instanceof ApiError && error.details !== null) {
      return { state: "failed", error: error.details };
    }
    answered = false;
    if (unreachable(error)) lose(error, wasReachable);
  }
  const followed: { nestId: string; moveId: string }[] = [];
  try {
    for (;;) {
      try {
        // Without an answer to the request, let the API confirm whether it arrived.
        const query = new URLSearchParams({ changeId });
        if (!answered) query.set("waitedMs", `${Math.max(0, Date.now() - startedAt)}`);
        const answer = await apiGet(nestPath(nestId, `/undos/${id}?${query}`), isUndoAnswer);
        setContact("live");
        if (answer.state !== "running") return answer;
        answered = true;
        const { moveId } = answer;
        if (moveId !== null && !followed.some((move) => move.moveId === moveId)) {
          const move = { nestId, moveId };
          followed.push(move);
          undoMoves.add(move);
          changed();
        }
      } catch (error) {
        if (!unreachable(error)) {
          if (!(error instanceof ApiError)) return { state: "unconfirmed" };
          if (error.code === "undo-not-received") return { state: "not-received" };
          const places = error.details?.places;
          return { state: "unconfirmed", ...(isUndoPlaces(places) && { places }) };
        }
        lose(error, true);
      }
      await wait(Date.now() - startedAt < MOVE_POLL_MS ? FIRST_POLL_MS : MOVE_POLL_MS);
    }
  } finally {
    for (const move of followed) undoMoves.delete(move);
    if (followed.length > 0) changed();
  }
}
