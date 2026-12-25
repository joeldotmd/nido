import { useCallback } from "react";
import { isString } from "@/lib/browser-storage";
import { useStoredSet } from "@/lib/use-stored-set";

/**
 * A sidebar list's open folders in a Nest, as Nest paths, remembered by this browser. The Explorer
 * and the Pages sidebar each keep their own.
 */
export function useOpenFolders(nestId: string, list: "explorer" | "pages" = "explorer") {
  const [openPaths, setOpenPaths, setFolderOpen] = useStoredSet(
    list === "explorer" ? `nido.openFolders.${nestId}` : `nido.openPageFolders.${nestId}`,
    isString,
  );

  const revealFolders = useCallback(
    (paths: string[]) => {
      setOpenPaths((current) =>
        paths.every((path) => current.has(path)) ? current : new Set([...current, ...paths]),
      );
    },
    [setOpenPaths],
  );

  return { openPaths, setFolderOpen, revealFolders };
}
