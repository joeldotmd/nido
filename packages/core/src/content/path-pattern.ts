import { posix } from "node:path";
import { unclosedBracket } from "../settings/setting-choices.js";

export type PatternProblem =
  | "empty"
  | "leading-slash"
  | "leading-exclamation-mark"
  | "trailing-slash"
  | "backslash"
  | "parent-folder"
  | "unclosed-bracket"
  | "unclosed-brace";

export type PathPattern =
  | { status: "ready"; matches: (path: string) => boolean }
  | { status: "invalid"; problem: PatternProblem };

function patternProblemMessage(pattern: string, problem: PatternProblem): string {
  const because = (reason: string) => `Unable to use pattern \`${pattern}\`: ${reason}.`;
  switch (problem) {
    case "empty":
      return "Unable to use an empty pattern.";
    case "leading-slash":
      return because("remove the first `/`");
    case "leading-exclamation-mark":
      return because("remove the first `!`");
    case "trailing-slash":
      return because("remove the last `/`");
    case "backslash":
      return because("replace `\\` with `/`");
    case "parent-folder":
      return because("remove `../`");
    case "unclosed-bracket":
      return because('it has a "[" without its "]"');
    case "unclosed-brace":
      return because('it has a "{" without its "}"');
  }
}

export class PathPatternError extends Error {
  readonly problem: PatternProblem;

  constructor(pattern: string, problem: PatternProblem) {
    super(patternProblemMessage(pattern, problem));
    this.name = "PathPatternError";
    this.problem = problem;
  }
}

function patternProblem(pattern: string): PatternProblem | null {
  if (pattern === "") return "empty";
  if (pattern.startsWith("/")) return "leading-slash";
  if (pattern.startsWith("!")) return "leading-exclamation-mark";
  if (pattern.includes("\\")) return "backslash";
  if (pattern.split("/").includes("..")) return "parent-folder";
  if (pattern.endsWith("/")) return "trailing-slash";
  const unclosed = unclosedBracket(pattern);
  if (unclosed === "[") return "unclosed-bracket";
  return unclosed === "{" ? "unclosed-brace" : null;
}

/**
 * Match paths relative to the starting folder, using `/` between names. A slash in the
 * pattern makes it match the whole path, so `*.md` matches at any depth and `./*.md`
 * only at the top. Wildcards also match dotfiles. Callers decide which files to hide.
 */
export function pathPattern(
  pattern: string,
  { caseSensitive }: { caseSensitive: boolean },
): PathPattern {
  // An accented letter can be one character in the pattern and two in the file name.
  const comparable = (text: string) => {
    const composed = text.normalize("NFC");
    return caseSensitive ? composed : composed.toLowerCase();
  };
  const glob = comparable(pattern.replace(/^(?:\.\/)+/u, ""));
  const problem = patternProblem(glob);
  if (problem) return { status: "invalid", problem };
  const wholePath = pattern.includes("/");
  return {
    status: "ready",
    matches: (path) => posix.matchesGlob(comparable(wholePath ? path : posix.basename(path)), glob),
  };
}
