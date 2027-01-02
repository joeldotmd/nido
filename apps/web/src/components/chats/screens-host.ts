import type { ChatsHost } from "@nido/chats/client";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useRef } from "react";
import { apiGet, apiSend, apiSendBytes } from "@/api/api-client";
import { nestPath } from "@/api/content-queries";
import { followEventStream } from "@/api/event-stream";
import { rawUrl } from "@/api/raw-url";
import { pathLink } from "@/routes/item-address";
import { useOpenInWorkspace } from "../nido/open-item";
import { useWorkspace } from "../nido/workspace-context";
import { pdfFirstPage } from "./pdf-first-page";

/**
 * The Web app's host for the Chats screens in the Nest `nestId`. Requests throw `ApiError`, which
 * the screens pass back. `followEventStream` opens a stream again after the browser gives up on it.
 */
export function useChatsHost(nestId: string): ChatsHost {
  const open = useOpenInWorkspace();
  const { nestParam } = useWorkspace();
  const router = useRouter();
  const openFile = useRef<ChatsHost["openFile"]>(() => {});
  // The open function changes with the tabs. Keep the host stable so the chat doesn't reload.
  useEffect(() => {
    openFile.current = (path, gesture, hash) =>
      open({ path }, { ...pathLink(nestParam, path), hash: hash || undefined }, { gesture });
  });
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
      fileUrl: (path) => rawUrl(nestId, path),
      pdfPicture: async (path, signal) =>
        (await pdfFirstPage(rawUrl(nestId, path), signal))?.url ?? null,
      openFile: (path, click, hash) => openFile.current(path, click, hash),
      itemAddress: (path, hash) =>
        router.buildLocation({ ...pathLink(nestParam, path), hash: hash || undefined }).publicHref,
    }),
    [nestId, nestParam, router],
  );
}
