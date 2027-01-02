import {
  keepPreviousData,
  queryOptions,
  replaceEqualDeep,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { MAX_IDS_PER_LOOKUP } from "@nido/core/addresses";
import type {
  ItemDetails,
  ItemsById,
  PageDocument,
  PageRestoreAnswer,
  PageRestoreBody,
  PageSaveAnswer,
  PageSaveBody,
} from "@nido/core/content-contract";
import { keepPosition, markPosition, positionOf } from "./answer-positions";
import { ApiError, apiGet, apiGetLabelled, apiSend, type Labelled } from "./api-client";
import { isPathRefusal, markRead, readingOf } from "./readings";
import {
  isEnsuredItemId,
  isItemDetails,
  isItemListing,
  isItemsById,
  isItemSummary,
  isNameSearchResult,
  isNestList,
  isNestSummary,
  isPageDocument,
  isPageDocumentRead,
  isPageDocumentUnchanged,
  isPageGroups,
  isPageRestoreAnswer,
  isPageSaveAnswer,
  isProjectList,
  isTextRead,
  isTrashList,
  isVideoCaptions,
  isAudioDetails,
} from "./api-guards";
import { parentPath } from "@/lib/nest-path";
import { retryQuietly } from "./query-client";

/** The peek: hidden items are listed too. Sent only when on. */
type Peek = { showHidden?: boolean };

/**
 * Only the Nido Pages and the folders with one somewhere below, as the Pages sidebar lists them.
 * Sent only when on.
 */
type PagesOnly = { pagesOnly?: boolean };

/**
 * `entry`, a trash entry's ID: the read is of a trashed item, from the trash, with its path where
 * it was. Sent only when set.
 */
type FromEntry = { entry?: string | undefined };

/**
 * Every key under a Nest starts `["nest", nestId]`, then names the answer, so live refresh and the
 * peek can invalidate one Nest, one kind of answer or one folder.
 */
export const contentKeys = {
  nests: () => ["nests"] as const,
  nest: (nestId: string) => ["nest", nestId] as const,
  details: (nestId: string) => ["nest", nestId, "details"] as const,
  folder: (
    nestId: string,
    path: string,
    { showHidden = false, pagesOnly = false }: Peek & PagesOnly = {},
  ) => ["nest", nestId, "folder", path, { showHidden, pagesOnly }] as const,
  itemByPath: (nestId: string, path: string) => ["nest", nestId, "item", path] as const,
  itemFacts: (nestId: string, path: string) => ["nest", nestId, "facts", path] as const,
  itemText: (nestId: string, path: string, force: boolean) =>
    ["nest", nestId, "text", path, { force }] as const,
  pageDocument: (nestId: string, path: string) => ["nest", nestId, "document", path] as const,
  captions: (nestId: string, path: string) => ["nest", nestId, "captions", path] as const,
  audioDetails: (nestId: string, path: string) => ["nest", nestId, "audio-details", path] as const,
  projects: (nestId: string, { showHidden = false }: Peek = {}) =>
    ["nest", nestId, "projects", { showHidden }] as const,
  pages: (nestId: string, { showHidden = false }: Peek = {}) =>
    ["nest", nestId, "pages", { showHidden }] as const,
  trash: (nestId: string) => ["nest", nestId, "trash"] as const,
  nameSearch: (
    nestId: string,
    name: string,
    {
      showHidden = false,
      type,
      pagesOnly = false,
      canContain = false,
      outside,
    }: NameSearchOptions = {},
  ) =>
    [
      "nest",
      nestId,
      "search",
      name,
      { showHidden, type: type ?? "any", pagesOnly, canContain, outside: outside ?? null },
    ] as const,
  itemById: (id: string) => ["item", id] as const,
  itemsByIds: (ids: readonly string[]) => ["items", ...ids] as const,
} satisfies Record<string, (...args: never[]) => QueryKey>;

/**
 * `key`, a `contentKeys` key, for a read from the trash entry `entry`: under the Trash's key, so a
 * change to the trash reads it again, and apart from the live item's.
 */
function entryKey(key: readonly unknown[], entry: string | undefined): QueryKey {
  return entry === undefined ? key : [...contentKeys.trash(String(key[1])), entry, ...key.slice(2)];
}

export function nestPath(
  nestId: string,
  route: string,
  query: Record<string, string | boolean> = {},
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    // Flags go only when on, as the API reads an absent flag as off.
    if (value === true) params.set(key, "true");
    else if (typeof value === "string") params.set(key, value);
  }
  const search = params.toString();
  return `/v1/nests/${encodeURIComponent(nestId)}${route}${search && `?${search}`}`;
}

export function useNests() {
  return useQuery({
    queryKey: contentKeys.nests(),
    queryFn: ({ signal }) => apiGet("/v1/nests", isNestList, { signal }),
  });
}

/** A Nest's own answer, for `useNest` and for the first screen's reads (`first-reads.ts`). */
export function nestQuery(nestId: string) {
  return queryOptions({
    queryKey: contentKeys.details(nestId),
    queryFn: ({ signal }) => apiGet(nestPath(nestId, ""), isNestSummary, { signal }),
  });
}

export function useNest(nestId: string) {
  return useQuery(nestQuery(nestId));
}

/**
 * Mark each object with the response's reading so we know which moves its paths already reflect.
 */
export async function readItems<T>(answer: Promise<Labelled<T>>): Promise<T> {
  const { body, label } = await answer;
  return markRead(body, label);
}

/** A batch lookup can span Nests. Use each item’s own reading. */
function markEach(answer: ItemsById): ItemsById {
  for (const item of Object.values(answer.items)) if (item) markRead(item, item.seen);
  return answer;
}

/**
 * Update the reading even when the cache reuses an unchanged item. When only the reading changes,
 * copy the outer object so previews render again and see the new reading. Reuse the items inside.
 */
export const keepReadings = (old: unknown, next: unknown) => {
  const shared = keepPosition(old, next);
  const seen = readingOf(next as object);
  const renewed =
    shared === old && typeof old === "object" && old !== null && readingOf(old) !== seen;
  if (!renewed) return markRead(shared, seen);
  const copy = Array.isArray(shared) ? [...shared] : { ...(shared as object) };
  return markPosition(markRead(copy, seen), positionOf(next));
};

/** A folder's listing, for `useFolder` and for the sidebar's `useQueries` over its open folders. */
export function folderQuery(
  nestId: string,
  path: string,
  { showHidden = false, pagesOnly = false, entry }: Peek & PagesOnly & FromEntry = {},
) {
  return queryOptions({
    queryKey: entryKey(contentKeys.folder(nestId, path, { showHidden, pagesOnly }), entry),
    queryFn: ({ signal }) =>
      readItems(
        apiGetLabelled(
          nestPath(nestId, "/items", { path, showHidden, pagesOnly, entry: entry ?? false }),
          isItemListing,
          { signal },
        ),
      ),
    structuralSharing: keepReadings,
    placeholderData: keepPreviousData,
  });
}

export function useFolder(
  nestId: string,
  path: string,
  {
    showHidden = false,
    pagesOnly = false,
    entry,
    enabled = true,
  }: Peek & PagesOnly & FromEntry & { enabled?: boolean } = {},
) {
  return useQuery({ ...folderQuery(nestId, path, { showHidden, pagesOnly, entry }), enabled });
}

/**
 * An item's lookup by ID, for `useItemById` and for the first screen's reads. Opening a row starts
 * the same lookup that `useItemById` uses to find the item's current path.
 */
export function itemByIdQuery(id: string) {
  return queryOptions({
    queryKey: contentKeys.itemById(id),
    queryFn: ({ signal }) =>
      readItems(apiGetLabelled(`/v1/items/${encodeURIComponent(id)}`, isItemDetails, { signal })),
    structuralSharing: keepReadings,
  });
}

export function useItemById(id: string, { enabled = true } = {}) {
  return useQuery({ ...itemByIdQuery(id), enabled });
}

/**
 * Look up at most `MAX_IDS_PER_LOOKUP` IDs per request. Each result is an item or null. `unreadable`
 * identifies unresolved IDs that might belong to a Nest with old records.
 * `pending` until every request has answered; `error` is the first failed
 * request's, and `retry` sends the failed requests again.
 */
export function useItemsByIds(ids: readonly string[]) {
  const parts: string[][] = [];
  for (let start = 0; start < ids.length; start += MAX_IDS_PER_LOOKUP) {
    parts.push(ids.slice(start, start + MAX_IDS_PER_LOOKUP));
  }
  return useQueries({
    queries: parts.map((part) => ({
      queryKey: contentKeys.itemsByIds(part),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiGet(`/v1/items?ids=${part.map(encodeURIComponent).join(",")}`, isItemsById, {
          signal,
        }).then(markEach),
      structuralSharing: (old: unknown, next: unknown) =>
        markEach(replaceEqualDeep(old, next) as ItemsById),
    })),
    combine: (results) => {
      const items = new Map<string, ItemDetails | null>();
      for (const result of results) {
        for (const [id, item] of Object.entries(result.data?.items ?? {})) items.set(id, item);
      }
      const failed = results.filter((result) => result.isError);
      return {
        items,
        unreadable: new Set(results.flatMap((result) => result.data?.unreadable ?? [])),
        pending: results.some((result) => result.isPending),
        error: failed[0]?.error ?? null,
        retry: () => {
          for (const result of failed) void result.refetch();
        },
      };
    },
  });
}

/**
 * An item's lookup by path, for `useItemByPath` and for the first screen's reads. Include the trash
 * entry in the query key so a trashed item and a live one can share a path.
 */
export function itemByPathQuery(
  nestId: string,
  path: string,
  { entry, seen }: FromEntry & { seen?: string | null } = {},
) {
  const read = (signal: AbortSignal, withSeen: string | null) =>
    readItems(
      apiGetLabelled(
        nestPath(nestId, "/items/by-path", {
          path,
          entry: entry ?? false,
          seen: withSeen ?? false,
        }),
        isItemSummary,
        { signal },
      ),
    );
  const key = entryKey(contentKeys.itemByPath(nestId, path), entry);
  return queryOptions({
    // Include the reading in the cache key. The original item may have moved, and another item may
    // now have this path.
    queryKey: seen ? [...key, { seen }] : key,
    // If the API rejects a stale reading, look up the current contents of the path without it.
    queryFn: ({ signal }) =>
      read(signal, seen ?? null).catch((error: unknown) => {
        if (seen && isPathRefusal(error) && error.code === "reading-stale") {
          return read(signal, null);
        }
        throw error;
      }),
    structuralSharing: keepReadings,
  });
}

export function useItemByPath(
  nestId: string,
  path: string,
  { enabled = true, entry, seen }: FromEntry & { enabled?: boolean; seen?: string | null } = {},
) {
  return useQuery({ ...itemByPathQuery(nestId, path, { entry, seen }), enabled });
}

/** `force` reads a file above the warning size. */
export function useItemText(
  nestId: string,
  path: string,
  { force = false, enabled = true, entry }: FromEntry & { force?: boolean; enabled?: boolean } = {},
) {
  return useQuery({ ...itemTextQuery(nestId, path, { force, entry }), enabled });
}

/** A file's text, for `useItemText` above and for an open that starts its reads at once. */
export function itemTextQuery(
  nestId: string,
  path: string,
  { force = false, entry }: FromEntry & { force?: boolean } = {},
) {
  return queryOptions({
    queryKey: entryKey(contentKeys.itemText(nestId, path, force), entry),
    queryFn: ({ signal }) =>
      apiGet(nestPath(nestId, "/items/text", { path, force, entry: entry ?? false }), isTextRead, {
        signal,
      }),
  });
}

/** The captions file beside a video: a `.vtt` with the same base name, or null. */
export function useVideoCaptions(nestId: string, path: string, { entry }: FromEntry = {}) {
  return useQuery({
    queryKey: entryKey(contentKeys.captions(nestId, path), entry),
    queryFn: ({ signal }) =>
      apiGet(
        nestPath(nestId, "/items/captions", { path, entry: entry ?? false }),
        isVideoCaptions,
        { signal },
      ),
  });
}

/** An audio file's title, artist, album, duration and cover, from its tags. */
export function useAudioDetails(
  nestId: string,
  path: string,
  { enabled = true, entry }: FromEntry & { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: entryKey(contentKeys.audioDetails(nestId, path), entry),
    queryFn: ({ signal }) =>
      apiGet(
        nestPath(nestId, "/items/audio-details", { path, entry: entry ?? false }),
        isAudioDetails,
        { signal },
      ),
    enabled,
  });
}

/** Reads a Page's document as the file is now, past any cache: a save's answer asks for it. */
export function readPageDocument(nestId: string, path: string): Promise<PageDocument> {
  return apiGet(nestPath(nestId, "/items/document", { path }), isPageDocument);
}

/** Every status a save answers with comes with its answer as the body, as Core gave it. */
const SAVE_ANSWER_STATUSES = [200, 403, 404, 409, 422];

/**
 * Sends a save of a Page's edits; Core's answer, whatever its status. With `keepalive`, a save of
 * up to 64 KB outlives the page, for a save sent as the tab is hidden or closed.
 */
export function savePageEdits(
  nestId: string,
  body: PageSaveBody,
  { keepalive = false }: { keepalive?: boolean } = {},
): Promise<PageSaveAnswer> {
  return apiSend("POST", nestPath(nestId, "/items/document/edits"), body, isPageSaveAnswer, {
    answers: SAVE_ANSWER_STATUSES,
    keepalive,
  });
}

/** Every status a Page's restore answers with comes with its answer as the body. */
const RESTORE_ANSWER_STATUSES = [200, 201, 403, 409, 422];

/**
 * Puts a deleted Page back with the edits made since: from the Nest's trash when it's there, else
 * rebuilt from the text sent. Core's answer, whatever its status.
 */
export function restorePage(nestId: string, body: PageRestoreBody): Promise<PageRestoreAnswer> {
  return apiSend("POST", nestPath(nestId, "/items/document/restore"), body, isPageRestoreAnswer, {
    answers: RESTORE_ANSWER_STATUSES,
  });
}

/** A read at a Page's path found another Page there; the Page kept its own document. */
export class AnotherPageAtPath extends Error {
  constructor() {
    super("Another page is at this page's path.");
    this.name = "AnotherPageAtPath";
  }
}

/** The Page each document was read for: the `id` its read was asked with. */
const readFor = new WeakMap<PageDocument, string | null>();

/** Whether `document` was read for another Page than `id`, as the last one opened at its path. */
export function readForAnother(document: PageDocument, id: string | null): boolean {
  return readFor.has(document) && readFor.get(document) !== id;
}

/**
 * A Page's document. Read again, it sends the revision it holds (`unlessRevision`) and keeps that
 * document when the file is unchanged, so a change beside the Page in its folder downloads a few
 * bytes, not the document. Its links stay resolved as they were until the file changes. A Page
 * with an `id` that's moved or renamed keeps the document read at its old path while it's read at
 * the new one: nothing waits, and the editor showing it stays as it is. Renamed, it's read the same
 * way; moved to another folder, in full, as its links go from there.
 * A read whose file holds another ID than the Page's document it holds, as when the Page moved
 * and another took its place, fails with `AnotherPageAtPath`: the Page keeps its document, and the
 * path is read again for whatever opens it next. It's the Page's own when its file holds the
 * listed `id`: a document read at this path for another Page, or for a Page copied inside a Git
 * repository, whose file keeps the ID it was copied with, gives way to the read. Each document
 * notes the Page it was read for (`readForAnother`), so another Page opened at the path waits for
 * its own read.
 */
export function usePageDocument(
  nestId: string,
  path: string,
  { enabled = true, entry, id = null }: FromEntry & { enabled?: boolean; id?: string | null } = {},
) {
  const queryClient = useQueryClient();
  return useQuery({ ...pageDocumentQuery(queryClient, nestId, path, { entry, id }), enabled });
}

/** A Page's document, as `usePageDocument` reads it, for it and for an open that starts at once. */
export function pageDocumentQuery(
  queryClient: QueryClient,
  nestId: string,
  path: string,
  { entry, id = null }: FromEntry & { id?: string | null } = {},
) {
  // Read from the trash, a Page is never followed to a new path.
  const pageId = entry === undefined ? id : null;
  /** The newest read of this Page at another path, before it moved: its path and document. */
  const readBeforeMove = () => {
    if (pageId === null) return undefined;
    const [newest] = queryClient
      .getQueryCache()
      .findAll({
        queryKey: contentKeys.pageDocument(nestId, path).slice(0, 3),
        predicate: (query) => query.meta?.pageId === pageId && query.state.data !== undefined,
      })
      .sort((left, right) => right.state.dataUpdatedAt - left.state.dataUpdatedAt);
    const document = newest?.state.data;
    return newest && isPageDocument(document)
      ? { path: String(newest.queryKey[3]), document }
      : undefined;
  };
  /** `document`, noted as read for this Page. */
  const answer = (document: PageDocument) => {
    readFor.set(document, id);
    return document;
  };
  return queryOptions({
    queryKey: entryKey(contentKeys.pageDocument(nestId, path), entry),
    meta: { pageId },
    placeholderData: () => readBeforeMove()?.document,
    // A changed read is kept as the document before with its changed parts: that's the document
    // the read was for.
    structuralSharing: (before: unknown, read: unknown) => {
      const kept = keepPosition(before, read);
      if (isPageDocument(read) && isPageDocument(kept) && readFor.has(read)) {
        readFor.set(kept, readFor.get(read)!);
      }
      return kept;
    },
    queryFn: async ({ signal, queryKey }): Promise<PageDocument> => {
      // Moved to another folder, its links go from there: it's read in full.
      const before = readBeforeMove();
      const renamed = before && parentPath(before.path) === parentPath(path) ? before : undefined;
      const own = queryClient.getQueryData<PageDocument>(queryKey);
      const held = own ?? renamed?.document;
      if (!held) {
        return answer(
          await apiGet(
            nestPath(nestId, "/items/document", { path, entry: entry ?? false }),
            isPageDocument,
            { signal },
          ),
        );
      }
      const query = { path, unlessRevision: held.revision, entry: entry ?? false };
      const read = await apiGet(nestPath(nestId, "/items/document", query), isPageDocumentRead, {
        signal,
      });
      if (isPageDocumentUnchanged(read)) {
        // Only update the position for this path. The read tells us nothing about the document now
        // at the old path.
        return answer(own ? markPosition(own, positionOf(read)) : held);
      }
      const sameId = id !== null && held.pageId === id;
      if (sameId && read.pageId !== null && read.pageId !== id) throw new AnotherPageAtPath();
      return answer(read);
    },
  });
}

export function useProjects(nestId: string, { showHidden = false }: Peek = {}) {
  return useQuery({
    queryKey: contentKeys.projects(nestId, { showHidden }),
    queryFn: ({ signal }) =>
      readItems(
        apiGetLabelled(nestPath(nestId, "/projects", { showHidden }), isProjectList, { signal }),
      ),
    structuralSharing: keepReadings,
    placeholderData: keepPreviousData,
  });
}

/** The Nest's Pages, in the Pages list's order; read only while `enabled`, as it's a long read. */
export function usePages(
  nestId: string,
  { showHidden = false, enabled = true }: Peek & { enabled?: boolean } = {},
) {
  return useQuery({
    enabled,
    queryKey: contentKeys.pages(nestId, { showHidden }),
    queryFn: ({ signal }) =>
      readItems(
        apiGetLabelled(nestPath(nestId, "/pages", { showHidden }), isPageGroups, { signal }),
      ),
    structuralSharing: keepReadings,
    placeholderData: keepPreviousData,
  });
}

/** The Nest's trash. A `trash-changed` event reads it again (`nest-changes.ts`). */
export function useTrash(nestId: string) {
  return useQuery({
    queryKey: contentKeys.trash(nestId),
    queryFn: ({ signal }) => apiGet(nestPath(nestId, "/trash"), isTrashList, { signal }),
  });
}

/**
 * Use `type: "page"` for pages alone, `"page,folder"` for pages and folders, `pagesOnly` for pages
 * and their ancestor folders, and `canContain` for folders and pages stored as folders. `outside`
 * leaves out the item at that path and everything in it.
 */
type NameSearchOptions = Peek &
  PagesOnly & { type?: "page" | "page,folder"; canContain?: boolean; outside?: string };

/**
 * Skip blank queries because the API rejects them. The API applies `type`, `canContain`, and
 * `outside` before counting results toward the limit.
 */
export function useNameSearch(
  nestId: string,
  name: string,
  {
    showHidden = false,
    type,
    pagesOnly = false,
    canContain = false,
    outside,
  }: NameSearchOptions = {},
) {
  return useQuery({
    queryKey: contentKeys.nameSearch(nestId, name, {
      showHidden,
      type,
      pagesOnly,
      canContain,
      outside,
    }),
    queryFn: ({ signal }) =>
      readItems(
        apiGetLabelled(
          nestPath(nestId, "/items/search", {
            name,
            showHidden,
            type: type ?? false,
            pagesOnly,
            canContain,
            outside: outside ?? false,
          }),
          isNameSearchResult,
          { signal },
        ),
      ),
    structuralSharing: keepReadings,
    placeholderData: keepPreviousData,
    enabled: name.trim() !== "",
  });
}

/**
 * Gives an item its stable ID, or finds the one it has. Nothing changes on screen until it answers.
 * A busy catalog is retried like a read; a file that changed during the write is tried once more.
 */
export function useIdentifyItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      nestId,
      path,
      seen = null,
    }: {
      nestId: string;
      path: string;
      seen?: string | null;
    }) =>
      apiSend(
        "POST",
        nestPath(nestId, "/items/identify"),
        { path, ...(seen === null ? {} : { seen }) },
        isEnsuredItemId,
      ),
    retry: (failureCount, error) =>
      retryQuietly(failureCount, error) ||
      (failureCount < 1 && error instanceof ApiError && error.code === "item-changed"),
    // Its folder's listings may show it without an ID, even when a retry after a lost answer says
    // `created: false`, and a Markdown file's own answers change, as its ID is written into it.
    // Only those are read again: a list elsewhere that still shows it without one opens it by
    // path, which finds the ID. Not awaited, so opening the item doesn't wait.
    onSuccess: (_ensured, { nestId, path }) =>
      void queryClient.invalidateQueries({
        queryKey: contentKeys.nest(nestId),
        predicate: ({ queryKey: [, , answer, at] }) =>
          answer === "folder" ? at === parentPath(path) : at === path,
      }),
  });
}
