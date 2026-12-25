import { posix } from "node:path";
import { defaultSettings, type NidoSettings } from "../settings/settings-keys.js";
import type { ItemSummary } from "./content-contract.js";

export type HiddenReason = NonNullable<ItemSummary["hidden"]["revealedBy"]>;

export type HiddenRules = {
  /** `files.hideDotfiles`: hide every path with a segment starting with `.`. */
  hideDotfiles: boolean;
  /** `files.hideGitIgnored`: hide Git-ignored items instead of dimming them. */
  hideGitIgnored: boolean;
  /** `files.hide`: glob patterns matched against the Nest-relative path. */
  patterns: string[];
  /** Set this for listings below the Nest root so patterns still match Nest-relative paths. */
  base?: string;
  /** The peek: show everything the rules hide. Never saved. */
  showHidden: boolean;
};

export type HiddenFacts = {
  gitIgnored: boolean;
  /** An entry Nido manages itself, such as `.nido` or a Page folder's `page.md`. */
  implementation: boolean;
};

export type HiddenClass = {
  show: boolean;
  /** Shown, but Git-ignored or revealed by the peek. */
  dimmed: boolean;
  /** The rule that hides the item, if any. */
  reason: HiddenReason | null;
};

/** The rules the `files.*` settings set, with the peek on or off. */
export function hiddenRulesFromSettings(
  values: Pick<NidoSettings, "files.hideDotfiles" | "files.hideGitIgnored" | "files.hide">,
  peek: { showHidden: boolean },
): HiddenRules {
  return {
    hideDotfiles: values["files.hideDotfiles"],
    hideGitIgnored: values["files.hideGitIgnored"],
    patterns: values["files.hide"],
    showHidden: peek.showHidden,
  };
}

export const DEFAULT_HIDDEN_RULES = hiddenRulesFromSettings(defaultSettings(), {
  showHidden: false,
});

/** `a/b/c` gives `a`, `a/b` and `a/b/c`, so a pattern matching a folder hides what's inside. */
export function pathAndAncestors(segments: string[]): string[] {
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

/** Whether the rules hide a Nest-relative path, and how it shows. */
export function classifyHidden(
  relPath: string,
  rules: HiddenRules,
  facts: HiddenFacts,
): HiddenClass {
  const segments = relPath === "." ? [] : relPath.split("/");
  const base = !rules.base || rules.base === "." ? [] : rules.base.split("/");
  // The base's own folders were asked for by path, so only the paths below it are matched.
  const paths = pathAndAncestors([...base, ...segments]).slice(base.length);
  const reason: HiddenReason | null = facts.implementation
    ? "implementation"
    : rules.hideDotfiles && segments.some((segment) => segment.startsWith("."))
      ? "dotfile"
      : rules.patterns.some((pattern) => paths.some((path) => posix.matchesGlob(path, pattern)))
        ? "pattern"
        : rules.hideGitIgnored && facts.gitIgnored
          ? "git-ignore"
          : null;
  const show = reason === null || rules.showHidden;
  return { show, dimmed: show && (reason !== null || facts.gitIgnored), reason };
}

/** Opening a hidden folder explicitly reveals its contents. */
export function rulesInside(
  folderPath: string,
  rules: HiddenRules,
  folderGitIgnored: boolean,
): HiddenRules {
  const folder = classifyHidden(folderPath, rules, {
    gitIgnored: folderGitIgnored,
    implementation: false,
  });
  return folder.reason ? { ...rules, showHidden: true } : rules;
}
