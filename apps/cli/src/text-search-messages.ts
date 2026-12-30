import type { TextQueryProblem } from "@nido/core";

export const NAME_OR_TEXT_NEEDED = "Enter a name, or use `--text <text>`.";

export const TEXT_GIVEN_TWICE = "Unable to run `nido find`: use `--text` only once.";

export const EXPRESSION_FAILED =
  "The regular expression search failed. Try again without `--regex`.";

export const SLOW_EXPRESSION =
  "The regular expression was too slow on some lines, so some matches may be missing.";

export const TOO_LARGE = "larger than 2 MB";

export function needsText(option: "--regex" | "--match-case"): string {
  return `Unable to use \`${option}\` without \`--text\`.`;
}

export function notSearched(files: number): string {
  return `Not searched: ${files} ${files === 1 ? "file" : "files"}`;
}

export function moreFiles(files: number): string {
  return `and ${files} more ${files === 1 ? "file" : "files"}`;
}

/** Use an example if the shell could interpret the words inside double quotes. */
export function quotesNeeded(words: readonly string[]): string {
  const typed = words.join(" ");
  const text = /["$`\\!%]/.test(typed) ? "plant the beans" : typed;
  return `Put the words in quotes: \`nido find --text "${text}"\`.`;
}

const EXPRESSION_REASONS: Record<TextQueryProblem, string | null> = {
  empty: null,
  "line-break": "matches can't include line breaks",
  "unclosed-parenthesis": 'it has a "(" without its ")"',
  "unopened-parenthesis": 'it has a ")" without its "("',
  "unclosed-bracket": 'it has a "[" without its "]"',
  "trailing-backslash": "the last `\\` needs a character after it",
  other: null,
};

export function textProblemMessage(text: string, regex: boolean, problem: TextQueryProblem) {
  if (problem === "empty") return 'Unable to use `--text ""`: enter some text.';
  // A typed line break would also break the message.
  if (!regex || /[\r\n]/.test(text)) {
    return "Unable to use `--text`: matches can't span multiple lines.";
  }
  const reason = EXPRESSION_REASONS[problem];
  return `Unable to use \`${text}\` as a regular expression${reason ? `: ${reason}` : ""}.`;
}
