// The icon picker's search index and drawings. The picker loads them when it opens and drops them
// when it closes, so none of it stays in memory.
import { ICON_LIBRARIES, type IconLibraryId } from "@nido/core/icon-roles";
import { useCallback, useEffect, useState } from "react";
import { fetchIconData, type IconIndex } from "@nido/ui";
import { ICON_DATA_BASE } from "virtual:nido-icon-data";
import { parseIconIndex } from "./icon-search";

export type IconCatalog = {
  index: IconIndex;
  /** Unchecked drawings by `library/name`; each tile checks its own with `isIconDrawing`. */
  drawings: ReadonlyMap<string, unknown>;
};

export type IconCatalogState =
  { status: "loading" } | { status: "ready"; catalog: IconCatalog } | { status: "failed" };

// The library files are megabytes, so they get longer than the startup drawings' 5s.
const CATALOG_TIMEOUT_MS = 30_000;

export const drawingKey = (library: IconLibraryId, name: string) => `${library}/${name}`;

async function libraryDrawings(library: IconLibraryId): Promise<[string, unknown][]> {
  const file = await fetchIconData(ICON_DATA_BASE, `${library}/icons.json`, CATALOG_TIMEOUT_MS);
  const icons = typeof file === "object" && file !== null && "icons" in file ? file.icons : null;
  if (!Array.isArray(icons)) throw new Error(`${library}/icons.json isn't an icon file`);
  return icons.flatMap((icon: unknown) =>
    typeof icon === "object" && icon !== null && "name" in icon && typeof icon.name === "string"
      ? [[drawingKey(library, icon.name), "drawing" in icon ? icon.drawing : undefined]]
      : [],
  );
}

export async function loadIconCatalog(): Promise<IconCatalog> {
  const [index, ...libraries] = await Promise.all([
    fetchIconData(ICON_DATA_BASE, "index.json", CATALOG_TIMEOUT_MS).then(parseIconIndex),
    ...ICON_LIBRARIES.map(libraryDrawings),
  ]);
  if (!index) throw new Error("index.json isn't an icon index");
  return { index, drawings: new Map(libraries.flat()) };
}

/** The catalog while the calling component is mounted, with `retry` after a failure. */
export function useIconCatalog(): { state: IconCatalogState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<IconCatalogState>({ status: "loading" });

  useEffect(() => {
    let current = true;
    setState({ status: "loading" });
    loadIconCatalog().then(
      (catalog) => current && setState({ status: "ready", catalog }),
      () => current && setState({ status: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { state, retry };
}
