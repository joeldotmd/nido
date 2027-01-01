import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { newPageTitles, pageNamingFromSettings } from "@nido/core/page-text";
import type { SavedBlock } from "./saved-block";

/**
 * Preview the title Core would give the new page, or return null for Untitled. The naming settings
 * decide which titles can name a folder. Load Core's page reader only when Move to first opens.
 */
export function newPageTitle(
  { text, blocks }: SavedBlock,
  settings: SettingsSnapshot["values"] | undefined,
): string | null {
  const naming = settings ? pageNamingFromSettings(settings) : undefined;
  return newPageTitles(text, blocks, "one", naming)[0] ?? null;
}
