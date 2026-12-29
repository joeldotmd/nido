import type { MatchRange, TextMatcher } from "./matching-lines.js";

export type ExpressionProblem =
  | "unclosed-parenthesis"
  | "unopened-parenthesis"
  | "unclosed-bracket"
  | "trailing-backslash"
  | "other";

export type ExpressionMatcher =
  | { status: "ready"; matcher: TextMatcher }
  | { status: "invalid"; problem: ExpressionProblem; detail: string };

/** Identify the first recognizable syntax error. The engine's wording varies by version. */
function expressionProblem(source: string): ExpressionProblem {
  let open = 0;
  let inBrackets = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === "\\") {
      index += 1;
      if (index === source.length) return "trailing-backslash";
    } else if (inBrackets) {
      if (character === "]") inBrackets = false;
    } else if (character === "[") inBrackets = true;
    else if (character === "(") open += 1;
    else if (character === ")") {
      if (open === 0) return "unopened-parenthesis";
      open -= 1;
    }
  }
  if (inBrackets) return "unclosed-bracket";
  return open > 0 ? "unclosed-parenthesis" : "other";
}

/**
 * Checks a valid expression for a required `\n`. The lines we search contain no line breaks.
 * A group or a top-level `|` can make `\n` optional, so we let those patterns run even if
 * they match nothing.
 */
export function needsLineBreak(source: string): boolean {
  let open = 0;
  let inBrackets = false;
  let needed = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === "\\") {
      index += 1;
      const optional = /^(?:[?*]|\{0)/u.test(source.slice(index + 1, index + 3));
      if (source[index] === "n" && !inBrackets && open === 0 && !optional) needed = true;
    } else if (inBrackets) {
      if (character === "]") inBrackets = false;
    } else if (character === "[") inBrackets = true;
    else if (character === "(") open += 1;
    else if (character === ")") open -= 1;
    else if (character === "|" && open === 0) return false;
  }
  return needed;
}

function compile(source: string, flags: string): RegExp | Error {
  try {
    return new RegExp(source, flags);
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
}

/**
 * Any thread can validate an expression. Run matches only in a worker because a single
 * line can keep the engine busy indefinitely.
 */
export function expressionMatcher(source: string, caseSensitive: boolean): ExpressionMatcher {
  const flags = caseSensitive ? "g" : "gi";
  // Prefer Unicode mode so an emoji counts as one character. It rejects patterns like `a{`.
  const unicode = compile(source, `${flags}u`);
  const expression = unicode instanceof Error ? compile(source, flags) : unicode;
  if (expression instanceof Error) {
    return { status: "invalid", problem: expressionProblem(source), detail: expression.message };
  }
  const find = (line: string, within: number): MatchRange[] | null => {
    let ranges: MatchRange[] | null = null;
    let firstStart = 0;
    for (const match of line.matchAll(expression)) {
      ranges ??= [];
      // An empty match such as `^$` counts the line but leaves nothing to highlight.
      if (match[0] === "") continue;
      if (ranges.length === 0) firstStart = match.index;
      else if (match.index - firstStart > within) break;
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
    return ranges;
  };
  return { status: "ready", matcher: { mayMatch: () => true, find, canGiveUp: true } };
}
