/**
 * What users read about saving versions, word for word as approved. `history-texts-proposed.ts` has
 * the texts that aren't approved yet.
 */
import { MINIMUM_GIT_VERSION } from "../git/git-program.js";
import { savePauseText } from "./save-pause.js";
import type { NestFileMistake } from "./nest-file-mistake.js";
import type { SaveProgress } from "./save-nest.js";
import { sizeOfTotalText, sizeText } from "./size-text.js";

const MINIMUM_GIT = MINIMUM_GIT_VERSION.split(".").slice(0, 2).join(".");

/** For a pause in a Nest's status. `savePauseText` names a missing private folder. */
export function historyPauseText(code: string): string | null {
  if (code === "storage-full") {
    return "Version history paused: not enough disk space. Free up at least 500 MB to continue.";
  }
  if (code === "git-missing" || code === "git-placeholder") {
    return `Version history paused: Git isn't installed on this computer. Install Git ${MINIMUM_GIT} or newer to continue.`;
  }
  if (code === "git-too-old") {
    return `Version history paused: the Git version installed needs to be updated. Update Git to version ${MINIMUM_GIT} or newer to continue.`;
  }
  return code === "settings-mistake" ? savePauseText({ code }) : null;
}

/** `command` gives the monitor's account the folder. It goes on a line of its own. */
export function noAccessText(command: string): readonly string[] {
  return [
    "Version history paused: the background monitor doesn't have permission to save versions. Run this command to fix it:",
    `  ${command}`,
  ];
}

/** `what` is what didn't work, such as "turn on version history". */
export function outsideNestText(what: string, command: string): string {
  return `Unable to ${what}: this folder isn't in a Nest. Run \`${command}\` again inside your Nest's folder.`;
}

export function nestFileMistakeText(what: string, { line, problem }: NestFileMistake): string {
  const place = line === null ? "" : ` on line ${line}`;
  const detail = problem === null ? "" : ` (${problem})`;
  return `Unable to ${what}: \`.nido/nest.json\` has an error${place}${detail}. Fix the error and run the command again.`;
}

/** For a failure that can pass by itself. */
export const SAVE_FAILED_TEXT = "Unable to save the latest changes. Trying again soon.";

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

export function alreadyOnText(nestName: string): string {
  return `Version history is already on for \`${nestName}\`.`;
}

/** Below the line that says it's on, for a Nest that is a Git repository too. */
export function ownGitText(nestName: string): string {
  return `\`${nestName}\` is also a Git repository. Your commits and branches won't be affected.`;
}

/** Said right after turning it off. */
export function turnedOffText(nestName: string): string {
  return `${historyOffText(nestName)} Your existing versions won't be deleted.`;
}

export function alreadyOffText(nestName: string): string {
  return `Version history is already off for \`${nestName}\`.`;
}

export function historyOffText(nestName: string): string {
  return `Version history is off for \`${nestName}\`.`;
}

/** It's on, but the first version hasn't started yet. */
export function startingText(nestName: string): string {
  return `${historyOnText(nestName)} The first version will start saving in a few seconds.`;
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

/** Without a terminal, nobody can answer the question. `command` answers it. */
export function firstVersionNeedsYesText(estimatedBytes: number, command: string): string {
  return `Unable to turn on version history: the first version needs up to ${sizeText(estimatedBytes, "up")}. Run \`${command}\` to continue.`;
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

export const SAVING_NOW_TEXT = "Currently saving any unsaved changes.";

export const MONITOR_NOT_INSTALLED_TEXT =
  "Version history paused: the background monitor isn't installed. Run `nido daemon install` to continue.";
export const MONITOR_STOPPED_TEXT =
  "Version history paused: the background monitor isn't running. Run `nido daemon restart` to continue.";

/** `command` is the one that lists them. */
export function excludedPagesText(pages: number, command: string): string {
  return pages === 1
    ? `1 page isn't being saved because a \`.gitignore\` file excludes it. Run \`${command}\` to see it.`
    : `${count(pages, "page")} aren't being saved because a \`.gitignore\` file excludes them. Run \`${command}\` to see them.`;
}

/** The pages follow on lines of their own. `file` is a `.gitignore`. */
export function excludedByText(file: string): string {
  return `Excluded by \`${file}\`:`;
}

export function noExcludedPagesText(nestName: string): string {
  return `No pages in \`${nestName}\` are excluded by a \`.gitignore\` file.`;
}

export const OTHER_ACCOUNT_SAVES_TEXT =
  "Versions are being saved by another account on this computer.";

/** The folders follow on lines of their own, unless this account can't see which ones they are. */
export function ownRepositoriesText(folders: number, areListed: boolean): string {
  const text =
    folders === 1
      ? "1 folder isn't being saved because it has its own Git repository"
      : `${count(folders, "folder")} aren't being saved because they have their own Git repositories`;
  return `${text}${areListed ? ":" : "."}`;
}

export function historyLargeText(nestName: string, sizeBytes: number, limitBytes: number): string {
  return `Saved versions of \`${nestName}\` are using ${sizeText(sizeBytes, "up")} of disk space, more than your ${sizeText(limitBytes)} warning limit.`;
}

export function noRoomToPackText(nestName: string, missingBytes: number): string {
  return `Unable to compress the saved versions of \`${nestName}\` because there's not enough disk space. Free up at least ${sizeText(missingBytes, "up")}.`;
}
