import type { NestChangeEvent } from "@nido/core/content-contract";
import { ANSWER_SETTING_KEYS } from "@nido/core/setting-choices";
import { isRecord } from "@nido/ui";
import { useQueryClient, type Query, type QueryKey } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { parentPath } from "@/lib/nest-path";
import { useSettings } from "@/settings/settings-context";
import { ApiError } from "./api-client";
import { apiConnection } from "./api-connection";
import { isNestChangeEvent } from "./api-guards";
import { contentKeys, nestPath } from "./content-queries";
import { useDataSource } from "./data-source";
import { followEventStream, parseEventData } from "./event-stream";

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
  "text",
  "document",
  "audio-details",
  "fields",
  "collection",
];

/**
 * Whether `event` may have changed the answer under `queryKey`, a key from `contentKeys`. A changed
 * folder touches its listing and what's directly inside it, `page.md` included; a moved or deleted
 * folder touches everything inside. Items by ID are read again after any change outside the trash,
 * because a move or delete may arrive only as folder changes, but a `missing` one only when the
 * change could bring it back or the trash changed. A Collection's view follows a change to its
 * folder or to a page folder in it. Lists across the Nest and pages-only listings follow any
 * change to its files.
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
      (scope === "item" && missing)
    );
  }
  if (scope === "item") return !missing || couldBringBack(event, keyNestId);
  if (scope !== "nest" || keyNestId !== nestId) return false;
  if (event.type === "reset" || answer === "search") return true;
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
    // A Collection's view also reads the `page.md` of each page folder inside it.
    (answer === "collection" && folders.some((folder) => parentPath(folder) === path)) ||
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
 * The API starts watching the Nest only as the stream opens, so a stream that opens over answers
 * read, or being read, before it did may have missed changes, as may one opened again after the
 * browser gave up. Both load everything about the Nest again. Changes that arrive together load
 * once.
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
    // Checked as the stream opens, because the page's first reads usually start after this effect
    // and finish before then. The Nest's details don't count: they load first and say nothing a
    // change makes stale.
    const readBefore = () =>
      queryClient
        .getQueryCache()
        .findAll({ queryKey: contentKeys.nest(nestId) })
        .some(
          ({ queryKey, state }) =>
            queryKey[2] !== "details" &&
            (state.dataUpdatedAt > 0 || state.fetchStatus === "fetching"),
        );
    let opened = false;
    let pending: NestChangeEvent[] = [];
    const refresh = (event: NestChangeEvent) => {
      pending.push(event);
      if (pending.length > 1) return;
      queueMicrotask(() => {
        const events = pending;
        pending = [];
        const stale = ({ queryKey, state }: Query) => {
          const missing = state.error instanceof ApiError && state.error.code === "item-not-found";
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
      },
      onOpen(reopened) {
        apiConnection.report("live");
        // When the browser resumes the stream, the API sends what came after the last event's ID.
        // So only the first open, or one after the browser gave up, can have missed anything.
        if ((!opened && readBefore()) || reopened) refresh({ type: "reset" });
        opened = true;
      },
      onError: () => apiConnection.report("unreachable"),
    });
    return () => stream.close();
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
