import type { NidoSettings, SettingKey } from "@nido/core/settings-contract";
import type { IconRoleId, IconRoleSource } from "@nido/core/icon-roles";
import { ApiError, apiSend } from "@/api/api-client";
import { settingsSentence } from "./settings-status";

const SETTINGS_URL = "/v1/settings";
const UNREACHABLE = "Unable to connect to the server. Your change may not have been saved.";

// The new values come back through the settings stream, so the answer isn't read.
const ignoreAnswer = (_answer: unknown): _answer is unknown => true;

/** A save that Core refused or that never reached the API. The message is ready to show. */
export class SettingsSaveError extends Error {
  override name = "SettingsSaveError";
}

// A failure that the API didn't explain.
const FAILURE_MESSAGE = "Your change may not have been saved.";

/**
 * What to say when a save failed: the reason the `SettingsSaveError` carries, or `fallback` when
 * there's none. A row passes its own fallback to name the setting.
 */
export function saveErrorMessage(error: unknown, fallback = FAILURE_MESSAGE): string {
  return error instanceof SettingsSaveError ? error.message : fallback;
}

/**
 * Keyed by the folder's item ID or, for a Nest's top folder, the Nest's ID. `layout: null` removes
 * the entry, so the folder follows `contents.layout` again. Core changes only that entry, so
 * choices saved at the same time for other folders stay.
 */
export async function saveFolderLayout(
  id: string,
  layout: NidoSettings["contents.layout"] | null,
): Promise<void> {
  await sendEdit({ folderLayout: { id, layout } });
}

/** The same for one page's property layout, by the page's item ID. */
export async function savePropertyLayout(
  id: string,
  layout: NidoSettings["pages.propertyLayout"] | null,
): Promise<void> {
  await sendEdit({ propertyLayout: { id, layout } });
}

/** One interface icon for one icon theme; `icon: null` resets the role to its default. */
export type IconOverrideChange = { theme: string; role: IconRoleId; icon: IconRoleSource | null };

/**
 * `unset` removes keys from the file, so they go back to their defaults. Nothing is returned: the
 * new values reach the page through the settings stream. It's sent as the `web` client, so keys a
 * client may set are saved in its block.
 */
export async function saveSettings(
  set: Partial<NidoSettings>,
  unset: readonly SettingKey[] = [],
): Promise<void> {
  // Core refuses an empty edit, so only the parts that have keys are sent.
  await sendEdit({
    ...(Object.keys(set).length > 0 && { set }),
    ...(unset.length > 0 && { unset }),
  });
}

/**
 * Core changes only that entry of `appearance.iconOverrides`, so other roles, hand edits and roles
 * it doesn't know stay as they are.
 */
export async function saveIconOverride(change: IconOverrideChange): Promise<void> {
  await sendEdit({ iconOverride: change });
}

async function sendEdit(edit: object): Promise<void> {
  try {
    await apiSend("PATCH", SETTINGS_URL, { ...edit, client: "web" }, ignoreAnswer);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.details?.message) throw new SettingsSaveError(settingsSentence(error.message));
    if (error.kind === "unreachable") throw new SettingsSaveError(UNREACHABLE);
    throw new SettingsSaveError(
      error.kind === "server"
        ? "The server couldn't confirm the change. Check the setting before trying again."
        : "The server refused the change.",
    );
  }
}
