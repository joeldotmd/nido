import { posix } from "node:path";
import { unclosedBracket } from "../settings/setting-choices.js";
import { pathAndAncestors } from "./hidden-rules.js";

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

export type PathFilterOptions = {
  include?: readonly string[];
  /** Exclude matching paths and all descendants of matching folders. */
  exclude?: readonly string[];
  caseSensitive: boolean;
};

export type PathFilter =
  | {
      status: "ready";
      matches: (path: string) => boolean;
      /** Checks only this path because the caller never enters excluded folders. */
      excludes: (path: string) => boolean;
    }
  | { status: "invalid"; pattern: string; problem: PatternProblem };

export function pathFilter({
  include = [],
  exclude = [],
  caseSensitive,
}: PathFilterOptions): PathFilter {
  const included: ((path: string) => boolean)[] = [];
  const excluded: ((path: string) => boolean)[] = [];
  for (const [patterns, filters] of [
    [include, included],
    [exclude, excluded],
  ] as const) {
    for (const pattern of patterns) {
      const parsed = pathPattern(pattern, { caseSensitive });
      if (parsed.status === "invalid") return { ...parsed, pattern };
      filters.push(parsed.matches);
    }
  }
  const excludes = (path: string) => excluded.some((matches) => matches(path));
  return {
    status: "ready",
    matches: (path) =>
      (included.length === 0 || included.some((matches) => matches(path))) &&
      (excluded.length === 0 || !pathAndAncestors(path.split("/")).some(excludes)),
    excludes,
  };
}

/** Does the name continue after the closing brace, as in `{.env,.npm}rc`? */
function goesOnAfterBraces(pattern: string, at: number): boolean {
  let depth = 1;
  let end = at;
  for (; end < pattern.length && depth > 0; end += 1) {
    if (pattern[end] === "{") depth += 1;
    else if (pattern[end] === "}") depth -= 1;
  }
  return end < pattern.length && !"/,}".includes(pattern.charAt(end));
}

/** The parts of a pattern that start a file or folder name with a dot, as in `{.github,src}/**`. */
function dotfileParts(pattern: string): string[] {
  const parts: string[] = [];
  /** For each open brace, whether it starts a name. */
  const braces: boolean[] = [];
  let startsName = true;
  let from: { at: number; depth: number } | null = null;
  for (let at = 0; at <= pattern.length; at += 1) {
    const character = pattern.charAt(at);
    const closes = character === "," || character === "}";
    if (from && (character === "" || character === "/" || closes) && braces.length <= from.depth) {
      const part = pattern.slice(from.at, at);
      parts.push(closes && goesOnAfterBraces(pattern, at) ? `${part}*` : part);
      from = null;
    }
    if (character === "." && startsName && !from) from = { at, depth: braces.length };
    if (character === "{") braces.push(startsName);
    else if (character === ",") startsName = braces.at(-1) ?? false;
    else startsName = character === "/";
    if (character === "}") braces.pop();
  }
  return parts.filter((part) => part !== "." && part !== "..");
}

/**
 * Tests one name at a time. `.github/**` allows `.github` but leaves dotfiles inside it hidden.
 */
export function namedDotfiles(
  patterns: readonly string[],
  { caseSensitive }: { caseSensitive: boolean },
): (name: string) => boolean {
  const parts = patterns.flatMap(dotfileParts).flatMap((part) => {
    const parsed = pathPattern(part, { caseSensitive });
    return parsed.status === "ready" ? [parsed.matches] : [];
  });
  return (name) => parts.some((matches) => matches(name));
}
