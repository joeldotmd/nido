import type { ItemSummary } from "@nido/core/content-contract";
import { saveFolderLayout } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { useChosenValue } from "@/settings/use-chosen-value";
import type { LayoutMode } from "./workspace-types";

/** The layout Contents mode opens in before the settings arrive: `contents.layout`'s default. */
export const defaultLayout: LayoutMode = "grid";

/**
 * A folder's key in `contents.folderLayouts`: its item ID, so the choice follows it through moves
 * and renames, or the Nest's ID for the Nest's top folder. Null for a folder without an ID, such as
 * one inside `.git`: its layout isn't saved.
 */
export function folderLayoutKey(folder: Pick<ItemSummary, "id" | "path">, nestId: string) {
  return folder.path === "." ? nestId : folder.id;
}

/**
 * The layout a folder opens in: the user's own choice for it (`contents.folderLayouts`), else the
 * Layout setting (`contents.layout`).
 */
export function useSavedContentsLayout(key: string | null | undefined): LayoutMode {
  const values = useSettings().snapshot?.values;
  const own = key ? values?.["contents.folderLayouts"][key] : undefined;
  return own ?? values?.["contents.layout"] ?? defaultLayout;
}

/**
 * A choice shows at once and is saved for this folder only. When it can't be saved (no key,
 * offline, or settings.json can't be used), it still shows until the settings change.
 */
export function useContentsLayout(
  key: string | null,
): [layout: LayoutMode, choose: (layout: LayoutMode) => void] {
  const settings = useSettings();
  const { shown: layout, choose: show } = useChosenValue(useSavedContentsLayout(key));

  function choose(next: LayoutMode) {
    if (next === layout) return;
    show(next);
    if (key === null || settingsSaveBlock(settings)) return;
    // Unlike the Settings window, a save that fails keeps the choice on screen, unsaved: the folder
    // still switches.
    saveFolderLayout(key, next).catch(() => {});
  }

  return [layout, choose];
}
