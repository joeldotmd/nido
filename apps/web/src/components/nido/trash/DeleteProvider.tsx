import type { DeletePreview, ItemSummary, TrashListItem } from "@nido/core/content-contract";
import type { TrashShow } from "@nido/core/trash-shows";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "@nido/ui";
import { ApiError, apiGet, apiSend } from "@/api/api-client";
import { isDeleted, isDeletePreview, isTrashEmptied, trashedIn } from "@/api/api-guards";
import { contentKeys, nestPath } from "@/api/content-queries";
import { readAgain } from "@/api/read-again";
import { freshPath, seenField, seenPath, withFreshPaths, type SeenPath } from "@/api/readings";
import { unreachable } from "@/api/undo-queries";
import { parentPath } from "@/lib/nest-path";
import { InlineCodeText } from "../InlineCodeText";
import { MessageLines } from "../MessageLines";
import {
  FIXED_TAB_KEYS,
  trashedTabKey,
  useWorkspace,
  type WorkspaceTab,
} from "../workspace-context";
import { DeleteDialog } from "./DeleteDialog";
import { deletedText, deleteQuestion, emptiedText, emptyTrashQuestion } from "./delete-text";
import {
  checkingText,
  deletedSeveralText,
  deleteSeveralQuestion,
  runningText,
  nothingDeletedText,
  stoppedText,
  unknownText,
} from "../several/several-sentences";
import { severalToastId } from "../undo/join-changes";
import { followShownNest } from "../undo/shown-nest";
import { trashError } from "./trash-sentences";

/** What deleting a trash entry needs of it: a row of the Trash list, or the entry a page shows. */
export type DeleteEntry = Pick<TrashListItem, "id" | "name" | "path" | "kind">;

/**
 * Delete and "Empty trash", each asking first. Focus goes back to `returnFocus`, what chose the
 * action, when the question closes, if it's still on the page.
 */
export type DeleteActions = {
  /** Deletes a live item. */
  deleteItem(item: ItemSummary, returnFocus?: HTMLElement | null): void;
  /** Ask once before permanently deleting the selected items. Stop at the first failure. */
  deleteItems(items: readonly ItemSummary[], returnFocus?: HTMLElement | null): void;
  /** Deletes a trashed item, by its entry. */
  deleteEntry(entry: DeleteEntry, returnFocus?: HTMLElement | null): void;
  /**
   * Deletes what `show`'s Trash holds, everything under "All": `entries` are the ones it shows,
   * which the question counts, and only those go.
   */
  emptyTrash(
    entries: readonly Pick<TrashListItem, "id">[],
    show: TrashShow,
    returnFocus?: HTMLElement | null,
  ): void;
};

export const DeleteActionsContext = createContext<DeleteActions | null>(null);

/** Null where items can't be changed, such as in the demo: Delete and "Empty trash" are left out. */
export const useDeleteActions = () => useContext(DeleteActionsContext);

/** Show progress if either the preview checks or deletion takes longer than 1s. */
const SLOW_DELETE_MS = 1000;

/** How many previews to read at the same time. */
const PREVIEWS_AT_ONCE = 4;

/**
 * Read up to `PREVIEWS_AT_ONCE` previews in parallel. After a failure, send no new requests, wait
 * for those in progress, and report the first failure in list order.
 */
async function readPreviews(
  items: readonly ItemSummary[],
  read: (item: ItemSummary) => Promise<DeletePreview>,
): Promise<{ previews: DeletePreview[] } | { failed: ItemSummary; error: unknown }> {
  const previews = new Map<ItemSummary, DeletePreview>();
  const errors = new Map<ItemSummary, unknown>();
  const waiting = [...items];
  const readNext = async (): Promise<void> => {
    const item = errors.size === 0 ? waiting.shift() : undefined;
    if (!item) return;
    try {
      previews.set(item, await read(item));
    } catch (error) {
      errors.set(item, error);
    }
    return readNext();
  };
  await Promise.all(Array.from({ length: PREVIEWS_AT_ONCE }, readNext));
  const failed = items.find((item) => errors.has(item));
  if (failed) return { failed, error: errors.get(failed) };
  return { previews: items.flatMap((item) => previews.get(item) ?? []) };
}

const deletedPathsText = (paths: readonly string[]) =>
  paths.length === 1 && paths[0] !== undefined
    ? deletedText(paths[0])
    : deletedSeveralText(paths.length);

/** The question on screen, and what its button does. */
type Question = {
  title: string;
  text: ReactNode;
  returnFocus: HTMLElement | null;
  run(): Promise<void>;
};

/**
 * The keys of the tabs that show one of the trash entries `ids`: a tab on the entry, and a tab on
 * the item's own address whose read found it, or a folder it was in, in the trash.
 */
function tabKeysShowing(
  queryClient: QueryClient,
  nestId: string,
  ids: ReadonlySet<string>,
): Set<string> {
  const keys = new Set([...ids].map(trashedTabKey));
  for (const query of queryClient.getQueryCache().getAll()) {
    const { error } = query.state;
    if (!(error instanceof ApiError)) continue;
    const inTrash = trashedIn(error.details);
    if (!inTrash) continue;
    const entryId = "trash" in inTrash ? inTrash.trash.entryId : inTrash.insideTrashed.entryId;
    if (!ids.has(entryId)) continue;
    // An item's queries are keyed by its ID, or by its Nest and path, as its tab is.
    const [first, second, third, fourth] = query.queryKey;
    if (first === "item" && typeof second === "string") keys.add(second);
    if (first === "nest" && second === nestId && third === "item" && typeof fourth === "string") {
      keys.add(fourth);
    }
  }
  return keys;
}

/** Whether `tab` shows the live item at `path`, or one inside it. A trashed item's tab doesn't. */
function showsLiveItemAt(tab: WorkspaceTab, path: string): boolean {
  if (tab.key.startsWith(`${FIXED_TAB_KEYS.trash}/`)) return false;
  return tab.path === path || (tab.path?.startsWith(`${path}/`) ?? false);
}

/**
 * Gives the items under it Delete, and the Trash "Empty trash". Each asks first. Once confirmed,
 * the item goes for good: the message that says so has no Undo. Its tabs in this window close,
 * those of items inside a folder too; elsewhere they show the deleted-item page. If Core refuses to
 * delete the item, the error message stays visible until dismissed.
 */
export function DeleteProvider({ children }: { children: ReactNode }) {
  const { nest, closeTabsWhere } = useWorkspace();
  const queryClient = useQueryClient();
  const [question, setQuestion] = useState<Question | null>(null);
  // If the user requests another deletion while the previews load, keep the earlier dialog from
  // opening over the new one.
  const lastAsked = useRef("");

  const showError = useCallback(
    (id: string, error: unknown, path: string | null) => {
      toast.add({
        id,
        title: <MessageLines message={trashError(error, path, { nestName: nest.displayName })} />,
        description: undefined,
        // Keep deletion errors visible until dismissed, just like errors when moving an item to the
        // trash.
        timeout: 0,
      });
    },
    [nest.displayName],
  );
  const showDone = useCallback((id: string, message: string) => {
    toast.add({
      id,
      title: <InlineCodeText message={message} />,
      description: undefined,
      timeout: undefined,
    });
  }, []);
  const reloadTrash = useCallback(
    () => queryClient.invalidateQueries({ queryKey: contentKeys.trash(nest.id), exact: true }),
    [nest.id, queryClient],
  );

  /** Reads what the question needs, then asks it; a refusal shows instead. */
  const ask = useCallback(
    async (
      toastId: string,
      path: string | null,
      readPreview: () => Promise<DeletePreview>,
      returnFocus: HTMLElement | null,
      run: (preview: DeletePreview) => Promise<void>,
    ) => {
      lastAsked.current = toastId;
      let preview: DeletePreview;
      try {
        preview = await readPreview();
      } catch (error) {
        showError(toastId, error, path);
        return;
      }
      setQuestion({
        title: "Delete",
        text: deleteQuestion(preview),
        returnFocus,
        run: () => run(preview),
      });
    },
    [showError],
  );

  // Send the row’s `seen` value with both requests so the API can follow renames between preview
  // and deletion.
  const readDeletePreview = useCallback(
    (item: ItemSummary) =>
      withFreshPaths(nest.id, [seenPath(item)], readAgain, ([now]) => {
        const query = new URLSearchParams({ path: now!.path, ...seenField(now!) });
        return apiGet(
          nestPath(nest.id, `/items/delete-preview?${query.toString()}`),
          isDeletePreview,
        );
      }),
    [nest.id],
  );

  /**
   * Delete `item` using the path in `at`. Close its tabs and return its previous path. Throw if the
   * API refuses the request.
   */
  const sendDelete = useCallback(
    async (item: ItemSummary, at: SeenPath) => {
      try {
        const { path } = await withFreshPaths(nest.id, [at], readAgain, ([now]) =>
          apiSend(
            "POST",
            nestPath(nest.id, "/items/delete"),
            { path: now!.path, ...seenField(now!), confirmed: true },
            isDeleted,
          ),
        );
        closeTabsWhere(
          (tab) => (item.id !== null && tab.key === item.id) || showsLiveItemAt(tab, path),
        );
        return path;
      } finally {
        if (item.id)
          void queryClient.invalidateQueries({ queryKey: contentKeys.itemById(item.id) });
        void queryClient.invalidateQueries({
          queryKey: contentKeys.itemByPath(nest.id, item.path),
        });
        void queryClient.invalidateQueries({
          queryKey: [...contentKeys.nest(nest.id), "folder", parentPath(item.path)],
        });
      }
    },
    [closeTabsWhere, nest.id, queryClient],
  );

  const deleteItem = useCallback(
    (item: ItemSummary, returnFocus: HTMLElement | null = null) => {
      const toastId = `delete-${item.id ?? item.path}`;
      const at = freshPath(nest.id, seenPath(item));
      // Show any refusal in a toast.
      void ask(
        toastId,
        item.path,
        () => readDeletePreview(item),
        returnFocus,
        async () => {
          try {
            showDone(toastId, deletedText(await sendDelete(item, at)));
          } catch (error) {
            showError(toastId, error, item.path);
          }
        },
      );
    },
    [ask, nest.id, readDeletePreview, sendDelete, showDone, showError],
  );

  const deleteItems = useCallback(
    async (items: readonly ItemSummary[], returnFocus: HTMLElement | null = null) => {
      const toastId = severalToastId();
      lastAsked.current = toastId;
      const at = new Map(items.map((item) => [item, freshPath(nest.id, seenPath(item))]));
      const stopped = (item: ItemSummary, left: number, error: unknown) =>
        unreachable(error)
          ? unknownText("delete", item.name, left)
          : stoppedText(
              "delete",
              item.name,
              left,
              trashError(error, item.path, { nestName: nest.displayName }),
            );
      const showStopped = (done: readonly string[], why: string) =>
        toast.add({
          id: toastId,
          title:
            done.length === 0 ? (
              <MessageLines message={why} />
            ) : (
              <InlineCodeText message={deletedPathsText(done)} />
            ),
          description: done.length === 0 ? undefined : <MessageLines message={why} />,
          timeout: 0,
        });
      const shown = followShownNest(() => toast.close(toastId));
      const checking = setTimeout(() => {
        if (!shown.isShown() || lastAsked.current !== toastId) return;
        toast.add({ id: toastId, title: checkingText(items.length), timeout: 0 });
      }, SLOW_DELETE_MS);
      const read = await readPreviews(items, readDeletePreview);
      clearTimeout(checking);
      shown.stop();
      toast.close(toastId);
      if (!shown.isShown() || lastAsked.current !== toastId) return;
      if ("failed" in read) {
        const reason = trashError(read.error, read.failed.path, { nestName: nest.displayName });
        showStopped([], nothingDeletedText(reason));
        return;
      }
      setQuestion({
        title: "Delete",
        text: <InlineCodeText message={deleteSeveralQuestion(read.previews)} />,
        returnFocus,
        run: async () => {
          const slow = setTimeout(() => {
            toast.add({ id: toastId, title: runningText("delete", items.length), timeout: 0 });
          }, SLOW_DELETE_MS);
          const done: string[] = [];
          let why: string | null = null;
          for (const [index, item] of items.entries()) {
            try {
              done.push(await sendDelete(item, at.get(item) ?? seenPath(item)));
            } catch (error) {
              why = stopped(item, items.length - index - 1, error);
              break;
            }
          }
          clearTimeout(slow);
          if (why === null) showDone(toastId, deletedPathsText(done));
          else showStopped(done, why);
        },
      });
    },
    [nest.displayName, nest.id, readDeletePreview, sendDelete, showDone],
  );

  const deleteEntry = useCallback(
    (entry: DeleteEntry, returnFocus: HTMLElement | null = null) => {
      const toastId = `delete-${entry.id}`;
      const at = `/trash/${encodeURIComponent(entry.id)}`;
      const readPreview = () => apiGet(nestPath(nest.id, `${at}/delete-preview`), isDeletePreview);
      void ask(toastId, entry.path, readPreview, returnFocus, async () => {
        // Read before the delete: once it's gone, the tabs read it again and their answers change.
        const showing = tabKeysShowing(queryClient, nest.id, new Set([entry.id]));
        try {
          const { path } = await apiSend(
            "DELETE",
            nestPath(nest.id, at),
            { confirmed: true },
            isDeleted,
          );
          showDone(toastId, deletedText(path));
          closeTabsWhere((tab) => showing.has(tab.key));
        } catch (error) {
          showError(toastId, error, entry.path);
        } finally {
          void reloadTrash();
          void queryClient.invalidateQueries({ queryKey: ["item"] });
        }
      });
    },
    [ask, closeTabsWhere, nest.id, queryClient, reloadTrash, showDone, showError],
  );

  const emptyTrash = useCallback(
    (
      entries: readonly Pick<TrashListItem, "id">[],
      show: TrashShow,
      returnFocus: HTMLElement | null = null,
    ) => {
      if (entries.length === 0) return;
      lastAsked.current = "empty-trash";
      setQuestion({
        title: "Empty trash",
        text: emptyTrashQuestion(entries.length, show),
        returnFocus,
        run: async () => {
          const ids = new Set(entries.map((entry) => entry.id));
          const showing = tabKeysShowing(queryClient, nest.id, ids);
          try {
            const { deleted } = await apiSend(
              "DELETE",
              nestPath(nest.id, "/trash", show === "all" ? {} : { show }),
              { confirmed: true, entryIds: [...ids] },
              isTrashEmptied,
            );
            showDone("empty-trash", emptiedText(deleted));
            closeTabsWhere((tab) => showing.has(tab.key));
          } catch (error) {
            showError("empty-trash", error, null);
          } finally {
            void reloadTrash();
            void queryClient.invalidateQueries({ queryKey: ["item"] });
          }
        },
      });
    },
    [closeTabsWhere, nest.id, queryClient, reloadTrash, showDone, showError],
  );

  const actions = useMemo<DeleteActions>(
    () => ({
      deleteItem,
      deleteItems: (items, returnFocus) => void deleteItems(items, returnFocus),
      deleteEntry,
      emptyTrash,
    }),
    [deleteItem, deleteItems, deleteEntry, emptyTrash],
  );

  return (
    <DeleteActionsContext value={actions}>
      {children}
      <DeleteDialog
        question={question}
        onConfirm={() => {
          if (question) void question.run();
          setQuestion(null);
        }}
        onCancel={() => setQuestion(null)}
      />
    </DeleteActionsContext>
  );
}
