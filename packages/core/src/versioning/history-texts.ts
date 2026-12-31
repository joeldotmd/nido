/**
 * What users read about saving versions, word for word as approved. `history-texts-proposed.ts` has
 * the texts that aren't approved yet.
 */
import { savePauseText } from "./save-pause.js";
import type { SaveProgress } from "./save-nest.js";
import { sizeOfTotalText, sizeText } from "./size-text.js";

/** For a pause in a Nest's status. `savePauseText` names a missing private folder. */
export function historyPauseText(code: string): string | null {
  if (code === "storage-full") {
    return "Version history paused: not enough disk space. Free up at least 500 MB to continue.";
  }
  return code === "settings-mistake" ? savePauseText({ code }) : null;
}

/** For a notice in a Nest's status. Each entry goes on a line of its own. */
export function historyNoticeText(code: string): readonly string[] | null {
  if (code !== "move-stuck") return null;
  return [
    "This move is taking longer than usual. Its files won't be saved until it finishes.",
    "If it's stuck, run `nido web restart`, then `nido recover`.",
  ];
}

/** Shown when a monitor on another computer holds `writer.lock`. */
export function otherWriterText(deviceName: string): string {
  return `Versions are already being saved on \`${deviceName}\`. To save them here instead, stop Nido on \`${deviceName}\`.`;
}

const count = (number: number, noun: string) =>
  `${number.toLocaleString("en-US")} ${noun}${number === 1 ? "" : "s"}`;

/** Below `otherWriterText`. */
export function forgottenWriterText(deviceName: string): string {
  return `No longer using \`${deviceName}\`? Delete \`.nido/versioning/writer.lock\`.`;
}

export function historyOnText(nestName: string): string {
  return `Version history is on for \`${nestName}\`.`;
}

export function historyOffText(nestName: string): string {
  return `Version history is off for \`${nestName}\`.`;
}

export function firstVersionText({ files, bytes }: { files: number; bytes: number }): string {
  return `Saving the first version: ${count(files, "file")} (${sizeText(bytes)}).`;
}

export function firstVersionProgressText(progress: SaveProgress): string {
  const files = `${progress.files.toLocaleString("en-US")} of ${count(progress.totalFiles, "file")}`;
  const sizes = sizeOfTotalText(progress.bytes, progress.totalBytes);
  return `Saving the first version: ${files} (${sizes}).`;
}

/** Asked before a large first version. */
export function firstVersionQuestion(estimatedBytes: number, freeBytes: number): string {
  return `The first version needs up to ${sizeText(estimatedBytes, "up")}. You have ${sizeText(freeBytes, "down")} free. Continue?`;
}

export function noRoomForFirstVersionText(missingBytes: number): string {
  return `Unable to turn on version history: not enough disk space. Free up at least ${sizeText(missingBytes, "up")}, then try again.`;
}

/** `ago` is a duration in words, such as "3 minutes". */
export function allSavedText(ago: string): string {
  return `All changes saved ${ago} ago.`;
}

export function unsavedText(minutes: number): string {
  return `There are unsaved changes, saving in about ${count(minutes, "minute")}.`;
}

export const MONITOR_STOPPED_TEXT =
  "Version history paused: the background monitor isn't running. Run `nido daemon restart` to continue.";

/** `command` is the one that lists them. */
export function excludedPagesText(pages: number, command: string): string {
  return pages === 1
    ? `1 page isn't being saved because a \`.gitignore\` file excludes it. Run \`${command}\` to see it.`
    : `${count(pages, "page")} aren't being saved because a \`.gitignore\` file excludes them. Run \`${command}\` to see them.`;
}

export function historyLargeText(nestName: string, sizeBytes: number, limitBytes: number): string {
  return `Saved versions of \`${nestName}\` are using ${sizeText(sizeBytes, "up")} of disk space, more than your ${sizeText(limitBytes)} warning limit.`;
}

export function noRoomToPackText(nestName: string, missingBytes: number): string {
  return `Unable to compress the saved versions of \`${nestName}\` because there's not enough disk space. Free up at least ${sizeText(missingBytes, "up")}.`;
}
