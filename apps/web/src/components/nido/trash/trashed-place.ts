import { createContext, useCallback, useContext } from "react";

/** The trashed item a page shows: its trash entry, and where it was. */
export type TrashedPlace = {
  entryId: string;
  /** Where the item was, Nest-relative: its record's path, or its name for a damaged entry. */
  path: string;
};

/** Set around a trashed item's page: what it shows is read from the trash, read-only. */
export const TrashedPlaceContext = createContext<TrashedPlace | null>(null);

/** The trashed item the page shows, or null for a live one. */
export function useTrashedPlace(): TrashedPlace | null {
  return useContext(TrashedPlaceContext);
}

/**
 * The trash entry to read `path` from: the trashed item's, for its own path or one under it. Else
 * undefined, as for a picture elsewhere in the Nest, which is read live.
 */
export function useEntryFor(): (path: string) => string | undefined {
  const place = useTrashedPlace();
  return useCallback(
    (path: string) =>
      place && (path === place.path || path.startsWith(`${place.path}/`))
        ? place.entryId
        : undefined,
    [place],
  );
}
