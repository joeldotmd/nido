import { checkFolder, type ChatsHost } from "@nido/chats/client";
import type { ItemLinkActions } from "@nido/chats/screens";
import type { NestSummary } from "@nido/core/content-contract";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { chatFolderQuery } from "@/api/chats-queries";
import { retryQuietly } from "@/api/query-client";
import { ReplyItem } from "./ReplyItem";

/**
 * What a chat's links to items need. The chat's `folder` can start with `~`, which only the server
 * can place, so it names the Nest's folder the same way once. Until it does, only full paths in
 * the Nest are matched, by the path the browser already has.
 */
export function useItemLinks(
  host: ChatsHost,
  nest: NestSummary,
  folder: string | null,
): ItemLinkActions {
  const top = useQuery({
    ...chatFolderQuery(nest.id, ".", (path) => checkFolder(host, { path, in: "nest" })),
    retry: retryQuietly,
    enabled: folder !== null,
  });
  const named = top.data?.folder;
  const settled = !top.isPending;
  return useMemo(
    () => ({
      openFile: host.openFile,
      itemAddress: host.itemAddress,
      Item: ReplyItem,
      places:
        folder === null || !settled
          ? null
          : {
              folder,
              nestFolders: [nest.rootPath, ...(named === undefined ? [] : [named])],
              complete: named !== undefined,
            },
    }),
    [host, folder, settled, nest.rootPath, named],
  );
}
