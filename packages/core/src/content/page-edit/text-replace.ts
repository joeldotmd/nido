/** Replaces text in a file for a caller that knows only the text, not the editor's blocks. */

import { frontmatterBounds } from "../frontmatter-bounds.js";
import { isMarkdownFile, pageIdInText } from "../new-text.js";
import {
  rewriteTextFile,
  type PageFileSaveOptions,
  type PageRewrite,
  type PageWriteFailure,
} from "./page-file-save.js";

export type TextReplacement = {
  /** Must match exactly once unless `all` is true. Omit to append `newText`. */
  oldText?: string;
  newText: string;
  /** Replace every match. */
  all?: boolean;
};

/** For missing or multiple matches, `edit` is the zero-based index of the failed edit. */
type ReplaceProblem =
  | { status: "no-match"; edit: number }
  /** `lines` lists the line numbers of the first matches, starting at 1. */
  | { status: "several-matches"; edit: number; count: number; lines: number[] }
  /** The edit would add, remove, or change the page ID, or make it unreadable. */
  | { status: "page-id"; problem: "added" | "changed" | "removed" | "unreadable" };

export type TextReplaceOutcome =
  /** `replaced` counts matches and appends, even if the final text is unchanged. */
  { status: "replaced"; replaced: number } | ReplaceProblem | PageWriteFailure;

const MAX_LINES = 5;

const withLf = (text: string) => text.replaceAll("\r\n", "\n");

/** Use the most common line ending so one stray line doesn't decide. CRLF wins ties. */
function lineBreakOf(text: string): "\r\n" | "\n" {
  const crlf = text.split("\r\n").length - 1;
  const all = text.split("\n").length - 1;
  return crlf > 0 && crlf * 2 >= all ? "\r\n" : "\n";
}

function matchesOf(text: string, wanted: string): number[] {
  const found: number[] = [];
  let at = text.indexOf(wanted);
  while (at !== -1) {
    found.push(at);
    at = text.indexOf(wanted, at + wanted.length);
  }
  return found;
}

function addToEnd(text: string, added: string, lineBreak: string): string {
  if (text === "") return added;
  if (!text.endsWith("\n")) return text + lineBreak + added;
  return text + added + (added.endsWith("\n") ? "" : lineBreak);
}

function lineAt(text: string, at: number): number {
  return text.slice(0, at).split("\n").length;
}

type Replaced = { text: string; replaced: number };

function replaceOne(
  text: string,
  { oldText, newText, all = false }: TextReplacement,
  edit: number,
): Replaced | ReplaceProblem {
  // Match `\r\n` and `\n` alike in a file that has `\r\n`, and keep every other byte.
  const crlf = text.includes("\r\n");
  const lineBreak = lineBreakOf(text);
  const next = crlf ? withLf(newText).replaceAll("\n", lineBreak) : newText;
  if (oldText === undefined) return { text: addToEnd(text, next, lineBreak), replaced: 1 };

  const wanted = crlf ? withLf(oldText) : oldText;
  const plain = crlf ? withLf(text) : text;
  const matches = matchesOf(plain, wanted);
  const first = matches[0];
  if (first === undefined) return { status: "no-match", edit };
  // "aa" matches "aaa" twice, but the matches overlap, so only one can be replaced.
  const second = matches[1] ?? plain.indexOf(wanted, first + 1);
  if (!all && second !== -1) {
    const places = matches.length > 1 ? matches : [first, second];
    const lines = places.slice(0, MAX_LINES).map((at) => lineAt(plain, at));
    return { status: "several-matches", edit, count: places.length, lines: [...new Set(lines)] };
  }

  // Track both positions to map each match back to the original line endings.
  let plainAt = 0;
  let textAt = 0;
  const moveTo = (target: number) => {
    while (plainAt < target) {
      textAt += crlf && text.startsWith("\r\n", textAt) ? 2 : 1;
      plainAt += 1;
    }
    return textAt;
  };
  const parts: string[] = [];
  let kept = 0;
  for (const at of matches) {
    parts.push(text.slice(kept, moveTo(at)), next);
    kept = moveTo(at + wanted.length);
  }
  parts.push(text.slice(kept));
  return { text: parts.join(""), replaced: matches.length };
}

/** Apply each edit to the previous result. If any edit fails, discard all edits. */
export function replaceText(
  text: string,
  edits: readonly TextReplacement[],
): Replaced | ReplaceProblem {
  let done: Replaced = { text, replaced: 0 };
  for (const [index, edit] of edits.entries()) {
    const result = replaceOne(done.text, edit, index);
    if ("status" in result) return result;
    done = { text: result.text, replaced: done.replaced + result.replaced };
  }
  return done;
}

const frontmatterOf = (text: string): string | null => {
  const bounds = frontmatterBounds(text);
  return bounds && text.slice(0, bounds.bodyStart);
};

/** Only Nido assigns page IDs. Links and page history depend on the original ID. */
function pageIdProblem(before: string, after: string): ReplaceProblem | null {
  const head = frontmatterOf(before);
  if (head !== null && head === frontmatterOf(after)) return null;
  const had = pageIdInText(before);
  const has = pageIdInText(after);
  if (had.kind === "none") {
    return has.kind === "none" ? null : { status: "page-id", problem: "added" };
  }
  if (has.kind === "none") return { status: "page-id", problem: "removed" };
  if (has.kind === "unreadable") return { status: "page-id", problem: "unreadable" };
  // Repairing a block Nido couldn't read is fine if the ID was already in it.
  const same = had.kind === "id" ? had.id === has.id : (head ?? before).includes(has.id);
  return same ? null : { status: "page-id", problem: "changed" };
}

/**
 * Save all edits in one write or none at all. If another program changes the file before the
 * write, retry with the new text. Like other writes, this throws for paths inside `.nido` or
 * `.git` or through a symlink. It also throws if the file is missing or isn't text.
 */
export async function replaceTextInFile(
  nestRoot: string,
  path: string,
  edits: readonly TextReplacement[],
  options: Pick<PageFileSaveOptions, "platform" | "fs"> = {},
): Promise<TextReplaceOutcome> {
  const result = await rewriteTextFile(
    nestRoot,
    path,
    options,
    ({ text }, filePath): PageRewrite<TextReplaceOutcome, TextReplaceOutcome> => {
      const made = replaceText(text, edits);
      if ("status" in made) return { answer: made };
      const problem = isMarkdownFile(filePath) ? pageIdProblem(text, made.text) : null;
      if (problem) return { answer: problem };
      const outcome = { status: "replaced", replaced: made.replaced } as const;
      // Leave the file and its modified time alone when nothing changes.
      return made.text === text ? { answer: outcome } : { write: made.text, saved: outcome };
    },
  );
  if ("saved" in result) return result.saved;
  if ("answer" in result) return result.answer;
  return result;
}
