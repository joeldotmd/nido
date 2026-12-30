import {
  findNidoNestRoot,
  runAction,
  searchTextAction,
  TextQueryError,
  type FoundFile,
  type FoundLine,
  type TextSearchSummary,
} from "@nido/core";
import { characterWidth, padName } from "./content-format.js";
import {
  findErrorMessage,
  nameOrPattern,
  OUTSIDE_NEST_FLAGS,
  processFindDeps,
  type FindCommandDeps,
} from "./find.js";
import type { ViewFlags } from "./content-view.js";
import { oneLine } from "./fields.js";
import { entryLimitNote, unreadableFoldersNote } from "./item-format.js";
import {
  EXPRESSION_FAILED,
  moreFiles,
  notSearched,
  SLOW_EXPRESSION,
  textProblemMessage,
  TOO_LARGE,
} from "../text-search-messages.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { danger, match, path, secondary, warning } from "../ui/style.js";

export type TextOptions = { text: string; regex: boolean; matchCase: boolean };

const MAX_LINES = 200;

/** Keeps one line of a minified file from filling the terminal. */
const MAX_LINE_LENGTH = 500;

const MAX_SKIPPED_ROWS = 10;

/** Prints matches as each file arrives, before the search finishes. */
export async function runFindTextCommand(
  name: string | undefined,
  { text, regex, matchCase }: TextOptions,
  deps: FindCommandDeps & { signal?: AbortSignal },
): Promise<boolean> {
  const printError = (message: string) =>
    deps.printError(danger(iconValue(getCliIcons(deps.iconMode).warning, message)));
  let nestRoot: string | undefined;
  let printed = false;
  const printBlock = (lines: string[]) => {
    if (lines.length === 0) return;
    if (printed) deps.print("");
    printed = true;
    for (const line of lines) deps.print(line);
  };
  try {
    nestRoot = (await findNidoNestRoot(deps.rootPath)) ?? undefined;
    const view = await deps.view?.(
      nestRoot ?? deps.rootPath,
      nestRoot === undefined ? OUTSIDE_NEST_FLAGS : {},
    );
    const { summary } = await runAction(
      searchTextAction,
      {
        text,
        regex,
        caseSensitive: matchCase,
        ...(name !== undefined && nameOrPattern(name)),
        types: view?.types,
        maxMatches: MAX_LINES,
        maxLineLength: MAX_LINE_LENGTH,
      },
      {
        folder: deps.rootPath,
        nestRoot,
        hidden: view?.hidden,
        signal: deps.signal,
        onFoundFile: (file) => printBlock(fileLines(file)),
      },
    );
    if (deps.signal?.aborted) return true;
    const failed = summary.cutBy.includes("expression-unavailable");
    if (summary.matchedFiles === 0 && !failed) printBlock(["No matches."]);
    printBlock(searchNotes(summary).map(secondary));
    printBlock(skippedFiles(summary));
    if (failed) printError(EXPRESSION_FAILED);
    return !failed;
  } catch (error) {
    printError(
      error instanceof TextQueryError
        ? textProblemMessage(text, regex, error.problem)
        : findErrorMessage(error, nestRoot === undefined),
    );
    return false;
  }
}

function fileLines({ path: filePath, lines }: FoundFile): string[] {
  const width = String(lines.at(-1)?.line ?? 0).length;
  return [
    path(oneLine(filePath)),
    ...lines.map((line) => `${secondary(String(line.line).padStart(width))}  ${marked(line)}`),
  ];
}

// Keep tabs to preserve indentation.
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g;

function marked(line: FoundLine): string {
  // One space per character preserves match offsets.
  const text = line.text.replace(CONTROL, " ");
  let shown = "";
  let at = 0;
  for (const { start, end } of line.matches ?? []) {
    shown += text.slice(at, start) + match(text.slice(start, end));
    at = end;
  }
  return shown + text.slice(at);
}

function searchNotes({ matches, cutBy, unreadableFolders }: TextSearchSummary): string[] {
  return [
    ...(cutBy.includes("matches") ? [`Showing the first ${matches} matches`] : []),
    ...(cutBy.includes("expression") ? [SLOW_EXPRESSION] : []),
    ...(unreadableFolders > 0 ? [unreadableFoldersNote(unreadableFolders)] : []),
    ...(cutBy.includes("entries") ? [entryLimitNote()] : []),
  ];
}

function skippedFiles({ tooLarge, unreadable }: TextSearchSummary): string[] {
  const files = [...tooLarge.map((file) => ({ path: file.path, reason: TOO_LARGE })), ...unreadable]
    .map((file) => ({ ...file, path: oneLine(file.path) }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  if (files.length === 0) return [];
  const shown = files.slice(0, MAX_SKIPPED_ROWS);
  const width = Math.max(...shown.map((file) => characterWidth(file.path)));
  const more = files.length - shown.length;
  return [
    warning(notSearched(files.length)),
    ...shown.map((file) => `${padName(file.path, width)}  ${secondary(file.reason)}`),
    ...(more > 0 ? [secondary(moreFiles(more))] : []),
  ];
}

export async function findText(
  name: string | undefined,
  text: TextOptions,
  iconMode: CliIconMode,
  flags: ViewFlags,
): Promise<void> {
  // Write directly to stdout because `console.log` hides EPIPE.
  const closed = new AbortController();
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
    closed.abort();
  });
  const success = await runFindTextCommand(name, text, {
    ...processFindDeps(iconMode, flags),
    print: (line) => process.stdout.write(`${line}\n`),
    signal: closed.signal,
  });
  if (!success) process.exitCode = 1;
}
