import type { ChatsHost } from "@nido/chats/client";
import { useMemo } from "react";
import { ApiError, apiGet, apiSend, apiSendBytes } from "@/api/api-client";
import { nestPath } from "@/api/content-queries";
import { followEventStream } from "@/api/event-stream";

/**
 * Chat screens show error messages verbatim. If the API returns no explanation,
 * use the screens' own fallback so users don't see an HTTP status.
 */
function withReason(error: unknown): never {
  if (!(error instanceof ApiError) || error.kind === "unreachable" || error.details?.message) {
    throw error;
  }
  throw new ApiError(error.kind, error.status, error.details, "Something went wrong.");
}

/**
 * The Web app's host for the Chats screens in the Nest `nestId`. Requests throw `ApiError`, which
 * the screens pass back. `followEventStream` opens a stream again after the browser gives up on it.
 */
export function useChatsHost(nestId: string): ChatsHost {
  return useMemo(
    () => ({
      get: (path, guard, signal) =>
        apiGet(nestPath(nestId, path), guard, { signal }).catch(withReason),
      post: (path, body, guard) =>
        apiSend("POST", nestPath(nestId, path), body, guard).catch(withReason),
      postBytes: (path, bytes, guard, options) =>
        apiSendBytes(nestPath(nestId, path), bytes, guard, options),
      follow: (path, events, onConnection) =>
        followEventStream(() => nestPath(nestId, path()), {
          onOpen: () => onConnection?.(true),
          onError: () => onConnection?.(false),
          events: Object.fromEntries(
            Object.entries(events).map(([name, handle]) => [
              name,
              (data: unknown) => {
                if (typeof data === "string") handle(data);
              },
            ]),
          ),
        }),
    }),
    [nestId],
  );
}
