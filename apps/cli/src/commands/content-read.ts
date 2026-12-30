import {
  ContentInspectError,
  ContentReadError,
  fileErrorCode,
  findNidoNestRoot,
  findTrashedById,
  FolderWithoutPageError,
  insideTrashedFolderError,
  LinePastEndError,
  plainFileErrorReason,
  readAction,
  readTrashedItem,
  readTrashedLines,
  requireHomePath,
  runAction,
  TrashError,
  trashExpirySentence,
  type LinesRead,
  type ReadAnswer,
} from "@nido/core";
import type { LineRange } from "../line-range.js";
import {
  cliPathFrom,
  formatDiscoveryEntryDetails,
  formatDiscoveryEntryList,
  type CliPlatform,
} from "./content-format.js";
import { cliSettings } from "./content-view.js";
import { ItemIdNotFoundError, requireItemById } from "./nest-target.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { canPageOutput, displayPagedOutput } from "../ui/pager.js";
import { resultsOutput } from "../ui/results-output.js";
import { danger, isCliColorEnabled, path as pathStyle, secondary, warning } from "../ui/style.js";

export type ContentReadCliOptions = {
  raw?: boolean;
  /** Line numbers count page properties too. */
  lines?: LineRange;
};

export type ContentReadCommandDeps = {
  rootPath: string;
  write(content: string): void;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
  interactive?: boolean;
  columns?: number;
  colorEnabled?: boolean;
  shouldPage?: (lines: string[]) => boolean;
  page?: (lines: string[]) => Promise<void>;
  renderMarkdown?: (markdown: string, options: { colors: boolean; columns: number }) => string;
  /** Reads `inputPath` from `rootPath`. Defaults to the read that also looks in the Nest's trash. */
  read?: (rootPath: string, inputPath: string) => Promise<ReadAnswer>;
  /** Now, for how long a trashed item has left. */
  now?: Date;
  /** Where the Home and its settings are found. Defaults to this process's. */
  env?: Readonly<Record<string, string | undefined>>;
};

function textLines(text: string): string[] {
  return text.replaceAll("\r\n", "\n").split("\n");
}

async function displayText(text: string, deps: ContentReadCommandDeps): Promise<void> {
  const lines = textLines(text);
  if (deps.shouldPage?.(lines) && deps.page) {
    await deps.page(lines);
    return;
  }
  deps.write(deps.interactive && !text.endsWith("\n") ? `${text}\n` : text);
}

/** Preserve the original line endings when piping output. */
async function displayNumberedText(
  { text, startLine, endLine }: Extract<LinesRead, { kind: "text" }>,
  deps: ContentReadCommandDeps,
): Promise<void> {
  if (!deps.interactive) {
    deps.write(text);
    return;
  }
  const width = String(endLine).length;
  const lines = textLines(text.replace(/\r?\n$/, "")).map(
    (line, index) => `${secondary(String(startLine + index).padStart(width))}  ${line}`,
  );
  await displayLines(lines, deps);
}

async function displayLines(lines: string[], deps: ContentReadCommandDeps): Promise<void> {
  if (deps.shouldPage?.(lines) && deps.page) {
    await deps.page(lines);
    return;
  }
  for (const line of lines) deps.print(line);
}

function renderMarkdownPreview(markdown: string, deps: ContentReadCommandDeps): string {
  const render =
    deps.renderMarkdown ??
    ((source: string, options: { colors: boolean; columns: number }) =>
      Bun.markdown.ansi(source, options));
  return render(markdown, {
    colors: deps.colorEnabled ?? false,
    columns: deps.columns ?? 80,
  });
}

/** Use the item's path in errors, even when the user supplied an ID. */
async function renderReadResult(
  result: ReadAnswer,
  path: string,
  deps: ContentReadCommandDeps,
  options: ContentReadCliOptions,
): Promise<boolean> {
  if (result.kind === "text") {
    await displayNumberedText(result, deps);
    return true;
  }

  if (result.kind === "binary") {
    printErrorLine(`\`${path}\` isn't a text file.`, deps);
    return false;
  }

  if (result.kind === "page") {
    for (const issue of result.issues) {
      deps.printError(warning(iconValue(getCliIcons(deps.iconMode).warning, issue.message)));
    }
    const body =
      deps.interactive && !options.raw ? renderMarkdownPreview(result.body, deps) : result.body;
    await displayText(body, deps);
    return true;
  }

  if (result.kind === "file") {
    if (result.content.kind === "text") {
      await displayText(result.content.text, deps);
      return true;
    }
    deps.printError(
      danger(
        iconValue(
          getCliIcons(deps.iconMode).warning,
          `Unable to show \`${pathStyle(cliPathFrom(deps.rootPath, result.node.path))}\` as text: it's binary or not valid UTF-8.`,
        ),
      ),
    );
    return false;
  }

  if (result.kind === "container") {
    await displayLines(
      formatDiscoveryEntryList(result.presentation.children, deps.platform, deps.iconMode),
      deps,
    );
    return true;
  }

  await displayLines(
    formatDiscoveryEntryDetails(result.node, deps.platform, deps.iconMode, deps.rootPath),
    deps,
  );
  return true;
}

/**
 * Return a reason that can finish an error message, without a final period.
 * Return null if the error already has a complete message. Use Core's
 * wording for system errors so raw system messages stay out of the output.
 */
export function readErrorReason(error: unknown): string | null {
  if (error instanceof ContentReadError) return error.reason;
  if (error instanceof ContentInspectError) {
    if (error.code === "not-found") return "it doesn't exist";
    if (error.code === "outside-root") return "it's outside the Nest or behind a symlink";
    // `not-traversable`: a repository's own `.git` content, opened only with `--internal`.
    return "it can't be opened here";
  }
  // Core words the trash's refusals, such as a path inside a trashed folder.
  if (error instanceof TrashError) return null;
  if (fileErrorCode(error) !== undefined) return plainFileErrorReason(error);
  // Anything else, such as a Home or parser error, is already worded for people.
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith("Unable to ") ? null : message.replace(/\.$/, "");
}

/** Why `path` can't be read, in plain words, as one sentence. */
export function readErrorMessage(error: unknown, path: string): string {
  const reason = readErrorReason(error);
  if (reason !== null) return `Unable to read \`${path}\`: ${reason}.`;
  return error instanceof Error ? error.message : String(error);
}

function linesErrorMessage(error: unknown, path: string, lines: LineRange): string {
  if (error instanceof FolderWithoutPageError) return `The folder \`${path}\` has no page.`;
  if (!(error instanceof LinePastEndError)) return readErrorMessage(error, path);
  if (error.totalLines === 0) return `\`${path}\` is empty.`;
  const { startLine, endLine } = lines;
  return startLine === endLine
    ? `Unable to read line ${startLine} of \`${path}\`: that line doesn't exist.`
    : `Unable to read lines ${startLine}-${endLine} of \`${path}\`: those lines don't exist.`;
}

function printReadError(
  error: unknown,
  path: string,
  deps: Pick<ContentReadCommandDeps, "printError" | "iconMode">,
  lines?: LineRange,
): void {
  printErrorLine(
    lines ? linesErrorMessage(error, path, lines) : readErrorMessage(error, path),
    deps,
  );
}

function printErrorLine(
  message: string,
  deps: Pick<ContentReadCommandDeps, "printError" | "iconMode">,
): void {
  deps.printError(danger(iconValue(getCliIcons(deps.iconMode).warning, message)));
}

/**
 * Before printing content, warn on stderr if the item is trashed, including its expiry when
 * available. Mention other items trashed from the same path. `path` is the item's path as typed.
 */
function printTrashNotes(
  result: ReadAnswer,
  path: string,
  deps: Pick<ContentReadCommandDeps, "printError" | "iconMode" | "now">,
): void {
  if (result.trash) {
    const expiry = trashExpirySentence(result.trash.expiresAt, deps.now ?? new Date());
    const line = `\`${path}\` is in the trash.${expiry === null ? "" : ` ${expiry}`}`;
    deps.printError(warning(iconValue(getCliIcons(deps.iconMode).warning, line)));
  }
  if (result.trashedAtPath) {
    const item = result.trash ? "An earlier item" : "An item";
    deps.printError(
      secondary(`${item} with this path is also in the trash. Run \`nido trash list\` to see it.`),
    );
  }
}

/**
 * Reads from `rootPath`, and from the trash of the Nest that holds it, if any, with when a
 * trashed item will be deleted under the time in trash in force.
 */
async function readWithTrash(
  rootPath: string,
  inputPath: string,
  env: Readonly<Record<string, string | undefined>>,
  lines?: LineRange,
): Promise<ReadAnswer> {
  const input = { path: inputPath, ...lines };
  const nestRoot = await findNidoNestRoot(rootPath);
  if (!nestRoot) return runAction(readAction, input, { folder: rootPath });
  const trashRetention = (await cliSettings(env))["trash.retention"];
  return runAction(readAction, input, { folder: rootPath, nestRoot, trashRetention });
}

export async function runContentReadCommand(
  inputPath: string,
  deps: ContentReadCommandDeps,
  options: ContentReadCliOptions = {},
): Promise<boolean> {
  try {
    const read =
      deps.read ??
      ((rootPath, path) => readWithTrash(rootPath, path, deps.env ?? process.env, options.lines));
    const result = await read(deps.rootPath, inputPath);
    printTrashNotes(result, inputPath, deps);
    return await renderReadResult(result, inputPath, deps, options);
  } catch (error) {
    printReadError(error, inputPath, deps, options.lines);
    return false;
  }
}

/** The terminal's deps for reading from `rootPath`. */
function terminalReadDeps(rootPath: string, iconMode: CliIconMode): ContentReadCommandDeps {
  const input = process.stdin;
  const output = process.stdout;
  const { write, print } = resultsOutput(iconMode);
  return {
    rootPath,
    write,
    print,
    printError: (line) => console.error(line),
    iconMode,
    interactive: Boolean(output.isTTY),
    columns: output.columns ?? 80,
    colorEnabled: isCliColorEnabled(),
    shouldPage: (lines) => canPageOutput(lines, { input, output }),
    page: async (lines) => {
      await displayPagedOutput(lines, { input, output, startAt: "top" });
    },
  };
}

export async function contentRead(
  inputPath: string,
  iconMode: CliIconMode = "auto",
  options: ContentReadCliOptions = {},
): Promise<void> {
  const deps = terminalReadDeps(process.cwd(), iconMode);
  if (!(await runContentReadCommand(inputPath, deps, options))) process.exitCode = 1;
}

export type ContentReadByIdDeps = Omit<ContentReadCommandDeps, "rootPath"> & {
  env: Record<string, string | undefined>;
};

/** `nido read --id <id>`: reads the item with this ID, in whichever Nest of the Home has it. */
export async function runContentReadByIdCommand(
  id: string,
  deps: ContentReadByIdDeps,
  options: ContentReadCliOptions = {},
): Promise<boolean> {
  let target: { nestRoot: string; path: string };
  try {
    target = await requireItemById(id, deps.env);
  } catch (error) {
    if (error instanceof ItemIdNotFoundError) {
      let trashed: boolean | null;
      try {
        trashed = await readTrashedById(id, deps, options);
      } catch (lookupError) {
        // A trash that can't be looked through says why, never that the ID is unknown.
        printReadError(lookupError, id, deps);
        return false;
      }
      if (trashed !== null) return trashed;
    }
    // Finding the ID's item fails with messages already worded for people, such as "Unable to
    // find an item with ID …" or "No Nido Home is set up yet".
    printErrorLine(error instanceof Error ? error.message : String(error), deps);
    return false;
  }
  return runContentReadCommand(target.path, { ...deps, rootPath: target.nestRoot }, options);
}

/**
 * Reads the trashed item with the ID, with its line, or refuses an ID inside a trashed folder.
 * Null when no Nest's trash has the ID.
 */
async function readTrashedById(
  id: string,
  deps: ContentReadByIdDeps,
  options: ContentReadCliOptions,
): Promise<boolean | null> {
  const found = await findTrashedById(await requireHomePath({ env: deps.env }), id);
  if (!found) return null;
  const { nest, entry } = found;
  if (!found.own) {
    printErrorLine(insideTrashedFolderError(found.path, entry.path).message, deps);
    return false;
  }
  try {
    const retention = (await cliSettings(deps.env))["trash.retention"];
    const result = options.lines
      ? await readTrashedLines(nest.rootPath, entry.id, options.lines, { retention })
      : await readTrashedItem(nest.rootPath, entry.id, { retention });
    printTrashNotes(result, entry.path, deps);
    return await renderReadResult(
      result,
      entry.path,
      { ...deps, rootPath: nest.rootPath },
      options,
    );
  } catch (error) {
    printReadError(error, entry.path, deps, options.lines);
    return false;
  }
}

export async function contentReadById(
  id: string,
  iconMode: CliIconMode = "auto",
  options: ContentReadCliOptions = {},
): Promise<void> {
  const deps = { ...terminalReadDeps(process.cwd(), iconMode), env: process.env };
  if (!(await runContentReadByIdCommand(id, deps, options))) process.exitCode = 1;
}
