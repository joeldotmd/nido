import type { SaveWarning } from "./save-file-list.js";
import type { SettingWarning } from "./version-history-settings.js";

/**
 * Why a Nest isn't saved until someone fixes it. Saving anyway would put private files in the main
 * history.
 */
export type SavePause =
  { code: "private-folder-missing"; folder: string } | { code: "settings-mistake" };

/** Wrong values for other settings fall back to a default, which exposes nothing. */
export function pauseForSettings(warnings: readonly SettingWarning[]): SavePause | null {
  const isUnsafe = warnings.some(
    ({ key }) => key === "versionHistory" || key === "deviceOnlyFolders",
  );
  return isUnsafe ? { code: "settings-mistake" } : null;
}

export function pauseForMissingFolder(warnings: readonly SaveWarning[]): SavePause | null {
  const missing = warnings.find(({ reason }) => reason === "device-only-folder-missing");
  return missing ? { code: "private-folder-missing", folder: missing.path } : null;
}

/** The sentence users see. */
export function savePauseText(pause: SavePause): string {
  return pause.code === "private-folder-missing"
    ? `Version history paused: private folder \`${pause.folder}\` not found. Restore the folder, or update your private folders.`
    : "Version history paused: `versionHistory` in `.nido/nest.json` has errors. Fix them to continue.";
}
