import type { NestChangeEvent } from "@nido/core/content-contract";
import { ANSWER_SETTING_KEYS } from "@nido/core/setting-choices";
import { isRecord } from "@nido/ui";
import { useQueryClient, type Query, type QueryKey } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { parentPath } from "@/lib/nest-path";
import { useSettings } from "@/settings/settings-context";
import { readSince } from "./answer-positions";
import { ApiError } from "./api-client";
import { apiConnection } from "./api-connection";
import { isNestChangeEvent } from "./api-guards";
import { contentKeys, nestPath } from "./content-queries";
import { useDataSource } from "./data-source";
import { followEventStream, parseEventData } from "./event-stream";
import { areElsewhere } from "./item-facts";

/** The folders whose contents `event` changed. */
function changedFolders(event: NestChangeEvent): string[] {
  switch (event.type) {
    case "folder-changed":
      return [event.path];
    case "item-changed":
    case "deleted":
      return [parentPath(event.path)];
    case "moved":
      return [parentPath(event.fromPath), parentPath(event.path)];
    case "catalog-changed":
    case "trash-changed":
    case "reset":
      return [];
  }
}

/** Whether `event` could mean the missing item `id` is back. */
export function couldBringBack(event: NestChangeEvent, id: unknown): boolean {
  switch (event.type) {
    case "folder-changed":
    case "catalog-changed":
    case "reset":
      // They name no item. A checkout or restore can show up only as a plain folder change.
      return true;
    case "item-changed":
    case "deleted":
      // Don't require an ID: a newly identified item's events lack one until the catalog refreshes.
      return event.id === null || event.id === id;
    case "moved":
      return event.id === id;
    case "trash-changed":
      return false;
  }
}

/**
 * Whether `queryKey` is a Pages-only listing. Any change in the Nest may change one, because it
 * keeps only folders with Pages somewhere below.
 */
const isPagesOnly = (queryKey: QueryKey) => {
  const options = queryKey[4];
  return queryKey[2] === "folder" && isRecord(options) && options.pagesOnly === true;
};

/**
 * Answers about one path, which `contentKeys` puts fourth, as do `pageFieldKeys` and
 * `collectionKeys`.
 */
const PATH_ANSWERS: readonly unknown[] = [
  "folder",
  "item",
  "facts",
  "text",
  "document",
  "audio-details",
  "fields",
  "collection",
];

/**
 * Whether `event` may have changed the answer under `queryKey`, a key from `contentKeys`. A changed
 * folder touches its listing, what's directly inside it, `page.md` included, and the listing its
 * own row is in; a moved or deleted folder touches everything inside. Items by ID are read again
 * after any change outside the trash, because a move or delete may arrive only as folder changes,
 * but a `missing` one only when the change could bring it back or the trash changed. Facts of an
 * item that's `missing` from its path follow any change, as it can be back or move on anywhere. A Collection's
 * view follows a change to its folder or to a page folder in it. Lists across the Nest and
 * pages-only listings follow any change to its files.
 */
export function isStaleAfter(
  nestId: string,
  event: NestChangeEvent,
  queryKey: QueryKey,
  missing = false,
): boolean {
  const [scope, keyNestId, answer, path] = queryKey;
  if (event.type === "trash-changed") {
    return (
      (scope === "nest" && keyNestId === nestId && answer === "trash") ||
      (scope === "item" && missing) ||
      (answer === "facts" && keyNestId === nestId && missing)
    );
  }
  if (scope === "item") return !missing || couldBringBack(event, keyNestId);
  if (scope !== "nest" || keyNestId !== nestId) return false;
  if (event.type === "reset" || answer === "search") return true;
  if (answer === "facts" && missing) return true;
  if (event.type === "catalog-changed") return false;
  if (answer === "projects" || answer === "pages" || isPagesOnly(queryKey)) return true;
  if (!PATH_ANSWERS.includes(answer) || typeof path !== "string") return false;
  const folders = changedFolders(event);
  const gone =
    event.type === "moved"
      ? [event.fromPath, event.path]
      : event.type === "deleted"
        ? [event.path]
        : [];
  return (
    folders.includes(path) ||
    folders.includes(parentPath(path)) ||
    // A change to a child folder's `page.md` can affect the parent listing, a Collection view and
    // its number of items.
    ((answer === "folder" || answer === "collection" || answer === "facts") &&
      folders.some((folder) => parentPath(folder) === path)) ||
    gone.some((goneFrom) => path.startsWith(`${goneFrom}/`))
  );
}

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/**
 * Follows the Nest's changes while its tab is visible and the data source is live. A hidden tab
 * lets go of its stream, because a browser allows only six connections to the API over HTTP/1.1.
 * The API can miss changes between a read and the start of the Nest watcher. When a new stream
 * sends `start`, refresh results that predate that position or have no comparable position. Let
 * pending reads finish before checking them. Changes that arrive together trigger one refresh.
 */
export function useNestChanges(nestId: string) {
  const { liveChanges } = useDataSource();
  const queryClient = useQueryClient();
  const visible = useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState !== "hidden",
  );

  useEffect(() => {
    if (!liveChanges || !visible || typeof EventSource === "undefined") return;
    const cache = queryClient.getQueryCache();
    // Remember the stream’s starting position for each read still in progress.
    const running = new Map<Query, string>();
    const readAgain = (stale: ReadonlySet<Query>) =>
      void queryClient.invalidateQueries({ predicate: (query) => stale.has(query) });
    const missed = ({ state }: Query, start: string) =>
      state.status !== "pending" && !(state.status === "success" && readSince(state.data, start));
    const start = (position: string) => {
      running.clear();
      const stale = new Set<Query>();
      let details: Query | undefined;
      for (const query of cache.getAll()) {
        if (!isStaleAfter(nestId, { type: "reset" }, query.queryKey)) continue;
        // The Nest name and home path have no position. Refresh them only if another result already
        // needs a refresh.
        if (query.queryKey[2] === "details") details = query;
        else if (query.state.fetchStatus !== "idle") running.set(query, position);
        else if (missed(query, position)) stale.add(query);
      }
      if (stale.size === 0) return;
      if (details) stale.add(details);
      readAgain(stale);
    };
    const unsubscribe = cache.subscribe(({ query }) => {
      const position = running.get(query);
      if (position === undefined || query.state.fetchStatus !== "idle") return;
      running.delete(query);
      // Let the cache notify other listeners of the first result before requesting it again.
      if (missed(query, position)) queueMicrotask(() => readAgain(new Set([query])));
    });
    let pending: NestChangeEvent[] = [];
    const refresh = (event: NestChangeEvent) => {
      pending.push(event);
      if (pending.length > 1) return;
      queueMicrotask(() => {
        const events = pending;
        pending = [];
        const stale = ({ queryKey, state }: Query) => {
          const missing =
            (state.error instanceof ApiError && state.error.code === "item-not-found") ||
            (queryKey[2] === "facts" && areElsewhere(state.data, queryKey[3]));
          return events.some((change) => isStaleAfter(nestId, change, queryKey, missing));
        };
        // Invalidating joins a first read still running, which may have read before the change.
        // Cancelling it first makes the invalidation read again.
        void queryClient.cancelQueries({
          predicate: (query) =>
            query.state.data === undefined &&
            query.state.fetchStatus === "fetching" &&
            stale(query),
        });
        void queryClient.invalidateQueries({ predicate: stale });
      });
    };
    const stream = followEventStream(nestPath(nestId, "/events"), {
      events: {
        change(data) {
          const event = parseEventData(data);
          if (isNestChangeEvent(event)) refresh(event);
        },
        start(data) {
          const event = parseEventData(data);
          if (isRecord(event) && typeof event.position === "string") start(event.position);
        },
      },
      onOpen: () => apiConnection.report("live"),
      onError: () => apiConnection.report("unreachable"),
    });
    return () => {
      stream.close();
      unsubscribe();
    };
  }, [liveChanges, visible, nestId, queryClient]);
}

/**
 * Loads everything about the Nest again when a setting its answers follow changes
 * (`ANSWER_SETTING_KEYS`). The API reads settings on each request, so nothing else is needed. The
 * first snapshot changes nothing: the answers shown were read with it.
 */
export function useSettingsChanges(nestId: string) {
  const { snapshot } = useSettings();
  const queryClient = useQueryClient();
  const followed =
    snapshot && JSON.stringify(ANSWER_SETTING_KEYS.map((key) => snapshot.values[key]));
  // While the stream is down there's no snapshot; what it says when it's back is compared with the
  // last one seen.
  const previous = useRef(followed);

  useEffect(() => {
    if (!followed) return;
    const before = previous.current;
    previous.current = followed;
    if (!before || before === followed) return;
    void queryClient.invalidateQueries({
      predicate: ({ queryKey }) => isStaleAfter(nestId, { type: "reset" }, queryKey),
    });
  }, [followed, nestId, queryClient]);
}
