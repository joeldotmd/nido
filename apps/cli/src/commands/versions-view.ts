/** How `nido versions list`, `show` and `diff` look in the terminal. */
import { posix } from "node:path";
import { replaceControlCharacters as safe } from "@nido/core";
import {
  type Comparison,
  type DeletedItem,
  type FileVersion,
  type FolderVersion,
  type FoundVersion,
  type LineChange,
  lookBackText,
  type SavedFile,
  type SavedVersion,
} from "@nido/core/versioning";
import {
  accent,
  border,
  danger,
  heading,
  path as pathStyle,
  secondary,
  success,
  successStrong,
} from "../ui/style.js";
import { formatHistoryTimestamp, styledHistoryPath } from "./content-catalog.js";
import { CONTROL } from "./find-text.js";

export const shortId = (id: string) => id.slice(0, 8);

/** The IDs with as many characters as it takes to tell them apart. */
export function distinctIds(ids: readonly string[]): string[] {
  let length = 8;
  while (new Set(ids.map((id) => id.slice(0, length))).size < new Set(ids).size) length += 1;
  return ids.map((id) => id.slice(0, length));
}

/** Nido's own records, such as the activity log, change with almost every save. */
export const isNidoFile = ({ path }: Pick<SavedFile, "path">) => path.startsWith(".nido/");

type Entry = { time: string; lines: string[] };

/** Entries as `nido history` shows them. They come with the newest first, and it goes last. */
export function timeline(newestFirst: readonly Entry[], timeZone?: string): string[] {
  const lines = newestFirst.toReversed().flatMap(({ time, lines: [...rest] }) => {
    const last = rest.pop() ?? "";
    return [
      `${border("o")} ${secondary(formatHistoryTimestamp(time, timeZone))}`,
      ...rest.map((line) => `${border("|")}  ${line}`),
      `${border("`")}  ${last}`,
      "",
    ];
  });
  return lines.slice(0, -1);
}

const movedPath = ({ path, from }: { path: string; from?: string }) =>
  from === undefined
    ? styledHistoryPath(safe(path))
    : `${styledHistoryPath(safe(from))} ${accent("→")} ${styledHistoryPath(safe(path))}`;

function whatHappened({ what, from, left }: SavedFile): string {
  if (what === "deleted") return left === undefined ? "Deleted" : "No longer saved";
  if (from !== undefined) return "Moved";
  return what === "added" ? "Added" : "Changed";
}

const styledLabel = (label: string) => (label === "Added" ? successStrong(label) : heading(label));

/** "2 files added, 1 changed", without Nido's own files. */
function fileCounts(files: readonly SavedFile[]): string {
  const counts = new Map<string, number>();
  for (const file of files.filter((one) => !isNidoFile(one))) {
    const label = whatHappened(file).toLowerCase();
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  if (counts.size === 0) return lookBackText.nidoFiles(files.length);
  return [...counts]
    .map(([label, count], index) => {
      const noun = index > 0 ? "" : count === 1 ? " file" : " files";
      return `${count.toLocaleString("en-US")}${noun} ${label}`;
    })
    .join(", ");
}

/** The note and where the version comes from, each on its own line if there is one. */
function details({ version, history }: FoundVersion): string[] {
  const source = [
    version.deviceName,
    version.client,
    history === "device-only" ? lookBackText.onlyOnThisDevice : undefined,
  ].filter((part) => part !== undefined);
  return [
    ...(version.note === undefined ? [] : [safe(version.note)]),
    ...(source.length === 0 ? [] : [secondary(safe(source.join(" · ")))]),
  ];
}

const titleLine = ({ name, id }: SavedVersion) => `${heading(safe(name))}  ${shortId(id)}`;

export function nestEntry(found: FoundVersion): Entry {
  const { version } = found;
  const lines = [titleLine(version), fileCounts(version.files), ...details(found)];
  return { time: version.time, lines };
}

export function folderEntry(one: FolderVersion): Entry {
  const { version, files } = one;
  const lines = [titleLine(version), movedPath(one)];
  if (files.length > 0) lines.push(fileCounts(files.map(({ file }) => file)));
  return { time: version.time, lines: [...lines, ...details(one)] };
}

export function fileEntry(one: FileVersion): Entry {
  const { version, file, hasNewContent } = one;
  const label = whatHappened(file);
  const both = file.from !== undefined && hasNewContent ? `${label} and changed` : label;
  const name = safe(posix.basename(file.path));
  const lines = [`${styledLabel(both)} ${name}  ${shortId(version.id)}`, movedPath(file)];
  return { time: version.time, lines: [...lines, ...details(one)] };
}

export function deletedEntry({ path, time, lastVersion, probablyMovedTo }: DeletedItem): Entry {
  const lines = [
    `${heading("Deleted")} ${safe(posix.basename(path))}`,
    styledHistoryPath(safe(path)),
  ];
  if (probablyMovedTo !== undefined)
    lines.push(lookBackText.probablyMovedTo(safe(probablyMovedTo)));
  lines.push(lookBackText.lastVersion(shortId(lastVersion)));
  return { time, lines };
}

/** One version with its files, for `nido versions show <version>`. */
export function versionLines({ version, history }: FoundVersion, timeZone?: string): string[] {
  const fields = [
    ["Version:", shortId(version.id)],
    ["Time:", formatHistoryTimestamp(version.time, timeZone)],
    ["Device:", version.deviceName],
    ["Client:", version.client],
    ["Note:", version.note],
  ] as const;
  const files = version.files.filter((file) => !isNidoFile(file));
  const width = Math.max(0, ...files.map((file) => whatHappened(file).length));
  const nidoFiles = version.files.length - files.length;
  return [
    heading(safe(version.name)),
    "",
    ...fields.flatMap(([label, value]) =>
      value === undefined ? [] : [`${secondary(label.padEnd(8))} ${safe(value)}`],
    ),
    ...(history === "device-only" ? [secondary(lookBackText.onlyOnThisDevice)] : []),
    "",
    ...files.map((file) => {
      const label = whatHappened(file);
      return `${styledLabel(label)}${" ".repeat(width - label.length)}  ${movedPath(file)}`;
    }),
    ...(nidoFiles > 0 ? [secondary(lookBackText.nidoFiles(nidoFiles))] : []),
  ];
}

/** A file's lines, safe to show in a terminal. */
export const textLines = (text: string) =>
  text
    .replace(/\r?\n$/, "")
    .split(/\r?\n/)
    .map((line) => line.replace(CONTROL, " "));

/** Unchanged lines shown before and after a change. */
const CONTEXT_LINES = 3;

const STYLES = {
  same: (line: string) => `  ${line}`,
  added: (line: string) => success(`+ ${line}`),
  removed: (line: string) => danger(`- ${line}`),
};

function partLines({ text, change }: LineChange, isFirst: boolean, isLast: boolean): string[] {
  const lines = text.split(/\r?\n/);
  const endsWithBreak = lines.at(-1) === "";
  if (endsWithBreak) lines.pop();
  const shown = lines.map((line) => STYLES[change](line.replace(CONTROL, " ")));
  if (change !== "same") {
    return endsWithBreak ? shown : [...shown, secondary(`  (${lookBackText.noLineBreak})`)];
  }
  const start = isFirst ? 0 : CONTEXT_LINES;
  const end = isLast ? 0 : CONTEXT_LINES;
  const hidden = shown.length - start - end;
  if (hidden <= 1) return shown;
  const skipped = secondary(`  … ${lookBackText.unchangedLines(hidden)}`);
  return [...shown.slice(0, start), skipped, ...shown.slice(shown.length - end)];
}

function hasOnlyNewLineEndings(lines: readonly LineChange[]): boolean {
  const side = (without: LineChange["change"]) =>
    lines
      .filter(({ change }) => change !== without)
      .map(({ text }) => text)
      .join("")
      .replaceAll("\r\n", "\n");
  return side("added") === side("removed");
}

export type FileDifference = {
  /** Null when that side has no such file. */
  before: string | null;
  after: string | null;
  comparison: Comparison;
};

export function differenceLines({ before, after, comparison }: FileDifference): string[] {
  const path = after ?? before ?? "";
  const moved = before !== null && after !== null && before !== after;
  const label = before === null ? "Added" : after === null ? "Deleted" : moved ? "Moved" : null;
  const place = moved
    ? `${pathStyle(safe(before))} ${accent("→")} ${pathStyle(safe(after))}`
    : pathStyle(safe(path));
  const title = label === null ? place : `${place} ${secondary(`(${label})`)}`;
  if (comparison.kind === "same") return [title];
  if (comparison.kind === "sizes") {
    return [title, lookBackText.sizes(comparison.before, comparison.after)];
  }
  const { lines } = comparison;
  if (hasOnlyNewLineEndings(lines)) return [title, lookBackText.onlyLineEndings];
  const last = lines.length - 1;
  return [title, ...lines.flatMap((part, at) => partLines(part, at === 0, at === last))];
}
