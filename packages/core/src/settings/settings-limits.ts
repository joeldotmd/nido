import {
  SETTING_UNITS,
  sourceLimitMessage,
  sourceLimitProblem,
  sourceLimitRelation,
  type SourceLimitKey,
} from "./setting-choices.js";
import type { SettingsEdit } from "./settings-edits.js";
import { SettingsError } from "./settings-errors.js";
import type { SourceLimits } from "./settings-evaluate.js";
import { defaultSettings } from "./settings-keys.js";

const DOWNLOAD_ONLY = "source.downloadOnlyAboveMB";

/**
 * Check the resulting pair only when an edit touches either limit. Unsetting restores the default.
 * Unrelated edits may leave existing crossed limits alone.
 */
export function checkSourceLimits(edit: SettingsEdit, limits: SourceLimits): void {
  const keys: SourceLimitKey[] = [DOWNLOAD_ONLY, "source.warnAboveMB"];
  for (const key of keys.filter((k) => edit.set.some(([setKey]) => setKey === k))) {
    const problem = sourceLimitProblem(key, limits[key], limits);
    if (problem) throw new SettingsError("invalid-edit", sourceLimitMessage(problem, key));
  }
  for (const key of keys.filter((k) => edit.unset.includes(k))) {
    const problem = sourceLimitProblem(key, limits[key], limits);
    if (problem) {
      throw new SettingsError(
        "invalid-edit",
        `Unable to unset ${key}: its default (${defaultSettings()[key]} ${SETTING_UNITS[key]}) is ${sourceLimitRelation(problem)}.`,
      );
    }
  }
}
