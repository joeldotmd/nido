import type { ItemMode } from "@nido/core/content-contract";
import { compactId, parseTitleAndId } from "@nido/core/addresses";
import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi, useNavigate, useRouterState } from "@tanstack/react-router";
import type { PageDocument } from "@nido/core/content-contract";
import { useEffect, useRef, type ReactNode } from "react";
import { ApiError } from "@/api/api-client";
import { trashedIn } from "@/api/api-guards";
import { readingOf } from "@/api/readings";
import {
  contentKeys,
  itemByPathQuery,
  useFolder,
  useIdentifyItem,
  useItemById,
  useItemByPath,
} from "@/api/content-queries";
import { ChatPage } from "@/components/chats/ChatPage";
import { NewChat } from "@/components/chats/NewChat";
import { ItemPage } from "@/components/nido/ItemPage";
import { FolderPath } from "@/components/nido/FolderPath";
import { LoadError } from "@/components/nido/LoadError";
import { PageWithoutRow } from "@/components/nido/panel-maximize";
import { useMoveActions } from "@/components/nido/move/move-actions";
import { InlineCodeText } from "@/components/nido/InlineCodeText";
import { wasLoaded } from "@/components/nido/page/kept-page";
import { followTitleWhenShown } from "@/components/nido/new-page-title";
import { DeletedPageView } from "@/components/nido/trash/DeletedPageView";
import { TrashedItemView } from "@/components/nido/trash/TrashedItemView";
import { useShowHidden } from "@/components/nido/use-show-hidden";
import { useWorkspace } from "@/components/nido/workspace-context";
import { toast } from "@nido/ui";
import { parentPath } from "@/lib/nest-path";
import { CHAT_ROUTE, NEW_CHAT_ROUTE } from "./chat-address";
import { itemLink, itemParams } from "./item-address";
import { DeletedItemView } from "./DeletedItemView";
import { NotFoundView } from "./NotFoundView";
import { WithoutTab } from "./WithoutTab";

const nestTopRoute = getRouteApi("/n/$nest/");
const pathRoute = getRouteApi("/n/$nest/open");
const itemRoute = getRouteApi("/n/$nest/$kind/$titleId");
const trashedItemRoute = getRouteApi("/n/$nest/trash/$entryId");
const chatRoute = getRouteApi(CHAT_ROUTE);

/** Shows the page in another mode. It isn't a new place, so it replaces the address. */
function useChangeMode() {
  const navigate = useNavigate();
  return (mode: ItemMode | undefined) =>
    void navigate({ to: ".", search: (previous) => ({ ...previous, mode }), replace: true });
}

/** If the item never opened, show the error without keeping a tab for it. */
function UnopenedPage({ children }: { children: ReactNode }) {
  return (
    <WithoutTab>
      <PageWithoutRow>{children}</PageWithoutRow>
    </WithoutTab>
  );
}

/** `/n/<nest>`: the Nest's top folder, the listing's `parent`. */
export function NestTopRoute() {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const { mode } = nestTopRoute.useSearch();
  const changeMode = useChangeMode();
  const top = useFolder(nest.id, ".", { showHidden });
  if (top.isError) {
    return (
      <UnopenedPage>
        <LoadError subject="Folder" error={top.error} onRetry={() => void top.refetch()} />
      </UnopenedPage>
    );
  }
  return (
    <ItemPage
      item={top.data?.parent ?? null}
      // A folder: the Nest's top folder only has Contents.
      address={{ path: ".", kind: "d" }}
      mode={mode}
      loadingFolderKey={nest.id}
      onModeChange={changeMode}
    />
  );
}

/**
 * `/n/<nest>/open?path=`: gives the item an ID if it has none and moves to its address. What can't
 * have an ID, such as a file inside `.git`, opens here read-only.
 */
export function PathRoute() {
  const { path } = pathRoute.useSearch();
  // A new path starts again, so an earlier path's ID never lands on it.
  return <PathForm key={path} path={path} />;
}

function PathForm({ path }: { path: string }) {
  const { nest, nestParam } = useWorkspace();
  const { mode } = pathRoute.useSearch();
  const navigate = pathRoute.useNavigate();
  const changeMode = useChangeMode();
  // Use the row’s reading so the API can follow a move. If the reading is stale, look up the path
  // without it.
  const seen = useRouterState({ select: (state) => state.location.state.seen ?? null });
  const item = useItemByPath(nest.id, path, { seen });
  const queryClient = useQueryClient();
  const { mutate: identify, data: identified, isIdle, isError: unidentifiable } = useIdentifyItem();
  // A stale answer may be an item that has left this path, such as a trashed Page whose name a new
  // Page took, so wait for the path to be read again.
  const summary = item.isStale ? undefined : item.data;
  const id = summary?.id ?? identified?.id ?? null;
  // In development, StrictMode can run the effect twice before `isIdle` changes.
  // Remember the request immediately so this form asks only once.
  const asked = useRef(false);

  useEffect(() => {
    if (!summary || summary.id !== null || !isIdle || asked.current) return;
    asked.current = true;
    identify(
      { nestId: nest.id, path: summary.path, seen: readingOf(summary) },
      {
        // So the item's address finds it in memory, and shows the same page while it loads.
        onSuccess: ({ id }) =>
          queryClient.setQueryData(itemByPathQuery(nest.id, path, { seen }).queryKey, {
            ...summary,
            id,
          }),
      },
    );
  }, [identify, isIdle, nest.id, summary, queryClient, path, seen]);

  useEffect(() => {
    if (summary && summary.path !== path) followTitleWhenShown(nest.id, path, summary.path);
  }, [nest.id, path, summary]);

  useEffect(() => {
    if (!summary || id === null) return;
    void navigate({
      to: "/n/$nest/$kind/$titleId",
      params: itemParams(nestParam, { ...summary, id }),
      search: { mode },
      // A Page's link to a heading in an item without an ID comes here with the heading's `#…`.
      hash: true,
      replace: true,
    });
  }, [id, navigate, nestParam, summary, mode]);

  const inTrash = item.error instanceof ApiError ? trashedIn(item.error.details) : null;
  if (inTrash && "trash" in inTrash) {
    return (
      <TrashedItemView
        key={inTrash.trash.entryId}
        entryId={inTrash.trash.entryId}
        tab="item"
        mark={inTrash.trash}
        address={{ path }}
      />
    );
  }
  if (inTrash) {
    return (
      <UnopenedPage>
        <InsideTrashedView message={insideTrashedText(path, inTrash.insideTrashed.path)} />
      </UnopenedPage>
    );
  }
  if (item.isError) {
    return (
      <UnopenedPage>
        {item.error instanceof ApiError && item.error.kind === "not-found" ? (
          <NotFoundView />
        ) : (
          <LoadError subject="Item" error={item.error} onRetry={() => void item.refetch()} />
        )}
      </UnopenedPage>
    );
  }
  // It shows loading until it moves to its address, unless it can't have an ID.
  return (
    <ItemPage
      item={summary && unidentifiable ? summary : null}
      address={{ path }}
      pending={summary ?? null}
      mode={mode}
      onModeChange={changeMode}
    />
  );
}

/** `/n/<nest>/trash/<entry id>`: a trashed item, read-only, in a tab on its trash entry. */
export function TrashedEntryRoute() {
  const { entryId } = trashedItemRoute.useParams();
  return <TrashedItemView key={entryId} entryId={entryId} tab="entry" />;
}

const newChatRoute = getRouteApi(NEW_CHAT_ROUTE);

/** `/n/<nest>/chats/new`. */
export function NewChatRoute() {
  const search = newChatRoute.useSearch();
  return (
    <NewChat
      inFolder={search.in ?? null}
      chosenFolder={search.folder ?? null}
      chosenAgent={search.agent ?? null}
      chosenModel={search.model ?? null}
      chosenEffort={search.effort ?? null}
      chosenMode={search.mode ?? null}
    />
  );
}

/** `/n/<nest>/chats/<chat id>`. */
export function ChatRoute() {
  const { chatId } = chatRoute.useParams();
  // Another chat starts again, with nothing of the one before.
  return <ChatPage key={chatId} chatId={chatId} />;
}

/** It has no Restore button, because a restore there would be of the whole folder. */
function InsideTrashedView({ message }: { message: string }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-5 text-center">
      <p className="text-ui-base text-muted-foreground max-w-md">
        <InlineCodeText message={message} />
      </p>
    </div>
  );
}

/** Both paths are relative to the Nest root. */
function insideTrashedText(path: string, folder: string): string {
  return `\`${path}\` is inside \`${folder}\`, which is in the trash.`;
}

/** `/n/<nest>/<kind>/<title>-<id>`. */
export function ItemRoute() {
  const { titleId } = itemRoute.useParams();
  const parsed = parseTitleAndId(titleId);
  if (!parsed) {
    return (
      <UnopenedPage>
        <NotFoundView />
      </UnopenedPage>
    );
  }
  // Another item starts again, so a move or delete is only ever told about the item it happened to.
  return <ItemById key={parsed.id} id={parsed.id} />;
}

/**
 * Shows a toast when the item moves to another folder while shown. A second move replaces it, and a
 * move run from this page's dialog has its own.
 */
function useMoveToast(id: string, path: string | undefined, nestName: string) {
  const shownPath = useRef(path);
  const moves = useMoveActions();
  useEffect(() => {
    const from = shownPath.current;
    shownPath.current = path;
    if (from === undefined || path === undefined || parentPath(path) === parentPath(from)) return;
    if (moves?.movedHere(from, path)) return;
    toast.add({
      id: `moved-${id}`,
      title: (
        <>
          Moved from <FolderPath path={parentPath(from)} nestName={nestName} /> to{" "}
          <FolderPath path={parentPath(path)} nestName={nestName} />
        </>
      ),
      // Clear the previous move’s Undo button when reusing its toast.
      description: undefined,
      timeout: undefined,
      actionProps: undefined,
    });
  }, [id, path, nestName, moves]);
}

function ItemById({ id }: { id: string }) {
  const { nest, nestParam } = useWorkspace();
  const queryClient = useQueryClient();
  const params = itemRoute.useParams();
  const { mode } = itemRoute.useSearch();
  const navigate = itemRoute.useNavigate();
  const changeMode = useChangeMode();
  const details = useItemById(id);
  // After a failed read, this is what was shown before it.
  const found = details.data;
  useMoveToast(id, found?.summary.path, nest.displayName);
  // The address of the item's own Nest: this one's, or its ID until that Nest's name is known.
  const nestOf = (nestId: string) => (nestId === nest.id ? nestParam : compactId(nestId));

  // Correct decorative address segments in place without losing the mode or fragment.
  const wanted = found && itemParams(nestOf(found.nestId), { ...found.summary, id });
  const misnamed =
    wanted !== undefined &&
    (wanted.nest !== params.nest ||
      wanted.kind !== params.kind ||
      wanted.titleId !== params.titleId);
  useEffect(() => {
    if (!wanted || !misnamed) return;
    void navigate({
      to: "/n/$nest/$kind/$titleId",
      params: wanted,
      search: true,
      hash: true,
      replace: true,
    });
    // `wanted` is new on every render; its parts are what matter.
  }, [misnamed, wanted?.nest, wanted?.kind, wanted?.titleId, navigate]);

  // The status region stays mounted while the item shows, so screen readers announce its deletion.
  const shown = (content: ReactNode, deleted = false) => (
    <>
      {content}
      <p role="status" className="sr-only">
        {deleted && "This item was deleted."}
      </p>
    </>
  );

  if (details.isError) {
    const { error } = details;
    const inTrash = error instanceof ApiError ? trashedIn(error.details) : null;
    if (inTrash && "trash" in inTrash) {
      // In the trash: the same tab shows it, read-only, at this address.
      return (
        <TrashedItemView
          key={inTrash.trash.entryId}
          entryId={inTrash.trash.entryId}
          tab="item"
          mark={inTrash.trash}
          address={{ id, kind: params.kind, title: parseTitleAndId(params.titleId)?.title }}
        />
      );
    }
    if (inTrash) {
      const lastSeen = error instanceof ApiError ? error.details?.lastKnownPath : undefined;
      const path = found?.summary.path ?? lastSeen ?? inTrash.insideTrashed.path;
      const view = (
        <InsideTrashedView message={insideTrashedText(path, inTrash.insideTrashed.path)} />
      );
      // It was shown here until its folder was trashed: its tab stays, and shows it once it's back.
      return found ? (
        shown(<PageWithoutRow>{view}</PageWithoutRow>)
      ) : (
        <UnopenedPage>{view}</UnopenedPage>
      );
    }
    if (error instanceof ApiError && error.code === "item-not-found") {
      const lastSeen = error.details;
      // Where it was: where Core last saw it, or where it showed here until a change on disk.
      const where =
        lastSeen?.nestId && lastSeen.lastKnownPath && lastSeen.nearestExistingParent
          ? {
              nestId: lastSeen.nestId,
              path: lastSeen.lastKnownPath,
              nearest: lastSeen.nearestExistingParent,
            }
          : found
            ? {
                nestId: found.nestId,
                path: found.summary.path,
                nearest: parentPath(found.summary.path),
              }
            : null;
      if (!where) {
        return (
          <UnopenedPage>
            <NotFoundView />
          </UnopenedPage>
        );
      }
      const { nestId, path, nearest } = where;
      const summary = found?.summary;
      // A Page this window loaded stays on screen, as the editor last had it, with "Restore".
      if (
        summary?.kind === "page" &&
        found?.nestId === nest.id &&
        wasLoaded(
          { nestId: nest.id, id, path: summary.path },
          queryClient.getQueryData<PageDocument>(contentKeys.pageDocument(nest.id, summary.path)),
        )
      ) {
        // In `shown`, so the status that stayed mounted while it showed announces the deletion.
        return shown(
          <DeletedPageView
            item={{ ...summary, id }}
            address={{ id, kind: params.kind, title: parseTitleAndId(params.titleId)?.title }}
          />,
          true,
        );
      }
      const view = (
        <DeletedItemView item={{ nestId, nest: nestOf(nestId), path }} nearest={nearest} />
      );
      // It was shown here until a change on disk: its tab stays current, for the next page.
      return found ? (
        shown(<PageWithoutRow>{view}</PageWithoutRow>, true)
      ) : (
        <UnopenedPage>{view}</UnopenedPage>
      );
    }
    return (
      <UnopenedPage>
        <LoadError subject="Item" error={error} onRetry={() => void details.refetch()} />
      </UnopenedPage>
    );
  }
  return shown(
    <ItemPage
      item={found?.summary ?? null}
      address={{ id, kind: params.kind, title: parseTitleAndId(params.titleId)?.title }}
      mode={mode}
      loadingFolderKey={id}
      onModeChange={changeMode}
    />,
  );
}
