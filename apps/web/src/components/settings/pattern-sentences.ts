import { hidePatternFault, type HidePatternFault } from "@nido/core/setting-choices";

/** What's wrong for each fault, then how to correct it, a line each. */
const CORRECTIONS: Record<HidePatternFault, string> = {
  empty: "Pattern required.",
  "starts-with-slash":
    "Invalid pattern.\nRemove `/` from the start of the pattern.\nPatterns match paths inside the Nest.",
  "starts-with-dot-slash": "Invalid pattern.\nRemove `./` from the start of the pattern.",
  "starts-with-exclamation":
    "Pattern exceptions aren't supported.\nRemove the leading `!` only if you want to hide matching files and folders.",
  "ends-with-slash":
    "Invalid pattern.\nRemove the final `/`.\nHiding a folder also hides everything inside it.",
  backslash: "Backslashes aren't allowed.\nReplace each `\\` with `/`.",
  "open-bracket": "Missing closing bracket.\nAdd `]` to close the bracket.",
  "open-brace": "Missing closing brace.\nAdd `}` to close the brace.",
};

/** Why `pattern` can't join `patterns`, as a message to show, or null when it can. */
export function patternProblem(pattern: string, patterns: readonly string[]): string | null {
  if (patterns.includes(pattern)) return `Pattern already listed.\n“${pattern}”`;
  const fault = hidePatternFault(pattern);
  return fault && CORRECTIONS[fault];
}
