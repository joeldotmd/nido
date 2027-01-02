/** Texts of `nido versions list`, `show` and `diff`. */
import { sizeText } from "./size-text.js";
import type { VersioningErrorCode } from "./versioning-errors.js";

const UNREADABLE = "Unable to read versions:";
const code = (text: string) => `\`${text}\``;
const number = (value: number) => value.toLocaleString("en-US");
const plural = (count: number, one: string, many = `${one}s`) =>
  `${number(count)} ${count === 1 ? one : many}`;

export const lookBackText = {
  /** `owner` is the account that saves versions, if the system knows its name. */
  private: (owner: string | null) =>
    `${UNREADABLE} only the account ${owner === null ? "that runs the background monitor" : code(owner)} can open them. To let other accounts read them, run \`nido settings set versionHistory.readableByOtherAccounts true\`.`,
  /** For any other code. */
  unreadable: (error: VersioningErrorCode) => {
    if (error === "history-damaged") return `${UNREADABLE} the version history is damaged.`;
    if (error === "read-denied") return `${UNREADABLE} this account can't open all of them.`;
    if (error === "home-invalid") {
      return `${UNREADABLE} \`.nido/home.json\` in your Home is missing or can't be used.`;
    }
    return "Unable to read versions. Try again in a moment.";
  },

  /** `name` is the Nest or the path. `next` says what to do, if there's anything. */
  noVersions: (name: string, next: string | null) =>
    `No versions of ${code(name)} yet.${next === null ? "" : ` ${next}`}`,
  turnOn: (command: string) => `Run ${code(command)} to start saving.`,
  seeProgress: (command: string) => `Run ${code(command)} to see the progress.`,
  openVersion: (command: string) => `Run ${code(command)} to see what changed.`,
  noDeletedItems: (name: string) => `No deleted items in ${code(name)}.`,
  versions: (shown: number, total: number) =>
    shown === total
      ? plural(total, "version")
      : `The newest ${number(shown)} of ${plural(total, "version")}`,
  deletedItems: (shown: number, total: number) =>
    shown === total
      ? plural(total, "deleted item")
      : `The newest ${number(shown)} of ${plural(total, "deleted item")}`,
  lastVersion: (id: string) => `Last version: ${id}`,
  probablyMovedTo: (path: string) => `This file may have been moved to ${code(path)}.`,
  onlyOnThisDevice: "Only on this device",
  nidoFiles: (count: number) => `${plural(count, "file")} in \`.nido\``,
  sameId: "Another file has the same ID. Its versions aren't listed here.",
  earlierItem: (path: string, lastVersion: string) =>
    `Another item was at ${code(path)} before. Its last version is ${code(lastVersion)}.`,

  outsideNest: (what: string) => `Unable to ${what}: that path is outside the Nest.`,
  shortVersion: (typed: string) =>
    `Unable to find version ${code(typed)}: enter at least 4 characters of its ID.`,
  unknownVersion: (typed: string, list: string) =>
    `Unable to find version ${code(typed)}. Run ${code(list)} to see all versions.`,
  /** The versions follow, one on each line. */
  severalVersions: (typed: string) =>
    `Unable to choose a version: more than one ID starts with ${code(typed)}. Use one of these instead:`,
  /** `showLast` is the command for the last version that has it. */
  notInVersion: (what: string, id: string, showLast: string | null) =>
    `Unable to ${what}: it isn't in version ${code(id)}.${
      showLast === null ? "" : ` Run ${code(showLast)} to see the last version that has it.`
    }`,
  wasAt: (path: string, before: string) => `${code(path)} was at ${code(before)} in this version.`,
  /** `saveCopy` is the command that writes the file somewhere else. */
  notText: (what: string, saveCopy: string) =>
    `Unable to ${what}: it isn't a text file. Run ${code(saveCopy)} to save a copy.`,
  tooLarge: (what: string, size: number, saveCopy: string) =>
    `Unable to ${what}: it's too large to show here (${sizeText(size)}). Run ${code(saveCopy)} to save a copy.`,

  /** Null stands for the files as they are now. */
  changesBetween: (older: string, newer: string | null) =>
    newer === null
      ? `Changes since version ${code(older)}`
      : `Changes from version ${code(older)} to version ${code(newer)}`,
  /** Without a path, only the files that the version changed are compared with the current ones. */
  onlyFilesOfVersion: "Only includes files changed in that version.",
  noVersionBefore: (id: string, show: string) =>
    `There's no version before ${code(id)}. Run ${code(show)} to see its files.`,
  noDifferences: "No differences.",
  onlyNidoFilesDiffer: "No differences outside `.nido`.",
  firstFiles: (shown: number, total: number) =>
    `Showing the first ${number(shown)} of ${plural(total, "file")}. Add a file's path to see only that file.`,
  unchangedLines: (count: number) => plural(count, "unchanged line"),
  noLineBreak: "No line break at the end",
  onlyLineEndings: "Only the line endings are different.",
  /**
   * Not text, too large, or too different to show line by line. Null when that side has no file,
   * which the line above says.
   */
  sizes: (before: number | null, after: number | null) => {
    if (before === null || after === null) return sizeText(before ?? after ?? 0);
    const rounded = [sizeText(before), sizeText(after)];
    const [from, to] =
      rounded[0] === rounded[1] ? [plural(before, "byte"), plural(after, "byte")] : rounded;
    return `Changed: ${from} → ${to}`;
  },
  /** `previous` is the command that compares it with the previous version. */
  cannotCompareNidoFile: (what: string, previous: string) =>
    `Unable to ${what} with the current file. To compare it with the previous version, run ${code(previous)}.`,
  cannotOpenCurrent: (what: string, reason: string) =>
    `Unable to ${what} with the current file: ${reason}.`,
};
