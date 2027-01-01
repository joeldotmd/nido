import { DEFAULT_HIDDEN_RULES, readSettings, type HiddenRules } from "@nido/core";
import type { ToolContext } from "./tool.js";

/**
 * Agents must ask for dotfiles and files Git ignores even if the user's settings show them.
 * The user's own patterns still hide matching files.
 */
export async function hiddenRules(
  { findHome }: ToolContext,
  show: { dotfiles?: boolean; gitIgnored?: boolean } = {},
): Promise<HiddenRules> {
  // Searching a folder must work even if the saved Home is missing.
  const homePath = await findHome().catch(() => null);
  const settings = homePath && (await readSettings(homePath, { client: "cli" })).values;
  return {
    ...DEFAULT_HIDDEN_RULES,
    patterns: settings ? settings["files.hide"] : DEFAULT_HIDDEN_RULES.patterns,
    hideDotfiles: !show.dotfiles,
    hideGitIgnored: !show.gitIgnored,
  };
}
