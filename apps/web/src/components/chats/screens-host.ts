import type { ChatsHost } from "@nido/chats/client";
import { useMemo } from "react";
import { apiGet, apiSend, apiSendBytes } from "@/api/api-client";
import { nestPath } from "@/api/content-queries";
import { followEventStream } from "@/api/event-stream";

/**
 * The Web app's host for the Chats screens in the Nest `nestId`. Requests throw `ApiError`, which
 * the screens pass back. `followEventStream` opens a stream again after the browser gives up on it.
 */
export function useChatsHost(nestId: string): ChatsHost {
  return useMemo(
    () => ({
      get: (path, guard, signal) => apiGet(nestPath(nestId, path), guard, { signal }),
      post: (path, body, guard) => apiSend("POST", nestPath(nestId, path), body, guard),
      postBytes: (path, bytes, guard, options) =>
        apiSendBytes(nestPath(nestId, path), bytes, guard, options),
      patch: (path, body, guard) => apiSend("PATCH", nestPath(nestId, path), body, guard),
      delete: (path, guard) => apiSend("DELETE", nestPath(nestId, path), {}, guard),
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
