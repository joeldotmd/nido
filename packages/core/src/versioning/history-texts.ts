/** What users read about saving versions, word for word as approved. */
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
  if (code === "read-only") {
    return "Version history paused: the disk with your Home is read-only. Make it writable to continue.";
  }
  return code === "settings-mistake" ? savePauseText({ code }) : null;
}

const count = (number: number, noun: string) =>
  `${number.toLocaleString("en-US")} ${noun}${number === 1 ? "" : "s"}`;

const saver = (account: string | null) =>
  account === null ? "the background monitor" : `the \`${account}\` account`;

/** `account` is the monitor's, or null when the system can't tell. */
export function nestUnreadableText(nestName: string, account: string | null): string {
  return `Version history paused: ${saver(account)} can't open every folder in \`${nestName}\`. Check the permissions of your Nest's folder.`;
}

/** A link or file is where Nido needs a folder of its own. */
export function notAFolderText(path: string, found: "link" | "file"): string {
  return `Version history paused: \`${path}\` has to be a regular folder, but it's a ${found}. Replace the ${found} with the real folder to continue.`;
}

/** Versions are still saved then, but nothing tells how that goes. */
export function statusFolderText(path: string, found: "link" | "file"): string {
  return `Unable to check version history: \`${path}\` has to be a regular folder, but it's a ${found}. Replace the ${found} with the real folder, then run the command again.`;
}

/** For a system that can't tell which account to give the folder to. */
export function noAccessToFolderText(folder: string): string {
  return `Version history paused: the background monitor doesn't have permission to save versions. Check the permissions of \`${folder}\`.`;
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

/** The folder is a Nest, but it isn't on the Home's list. */
export function unregisteredNestText(what: string): string {
  return `Unable to ${what}: this Nest isn't in your Home yet. Run \`nido nest adopt\` to add it, then run the command again.`;
}

/** `owner` is null when the system can't tell, or when it's this account. */
export function nestFileDeniedText(
  what: string,
  action: "read" | "change",
  owner: string | null,
): string {
  const next =
    owner === null
      ? "Check the file's permissions, then run the command again."
      : `Run the command again as \`${owner}\`, who owns the file.`;
  return `Unable to ${what}: your account can't ${action} \`.nido/nest.json\`. ${next}`;
}

export function nestFileBusyText(what: string): string {
  return `Unable to ${what}: another program is changing \`.nido/nest.json\`. Run the command again in a few seconds.`;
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
  if (code !== "move-stuck" && code !== "change-stuck") return null;
  return [
    `This ${code === "move-stuck" ? "move" : "change"} is taking longer than usual. Its files won't be saved until it finishes.`,
    "If it's stuck, run `nido web restart`, then `nido recover`.",
  ];
}

/** `files` is null when nobody knows how many. With `areListed`, they follow on their own lines. */
export function filesUnreadableText(
  files: number | null,
  account: string | null,
  areListed: boolean,
): string {
  if (files === null) {
    return `Some files aren't being saved because ${saver(account)} can't read them. Check their permissions${areListed ? ":" : "."}`;
  }
  return files === 1
    ? `1 file isn't being saved because ${saver(account)} can't read it. Check its permissions:`
    : `${count(files, "file")} aren't being saved because ${saver(account)} can't read them. Check their permissions:`;
}

/** `folders` is where the damaged versions were moved to. */
export function versionsDamagedText(
  nestName: string,
  folders: readonly string[],
): readonly string[] {
  return [
    `The saved versions of \`${nestName}\` were damaged, so they can't be shown anymore. New versions are being saved again.`,
    ...folders.map((folder) => `The damaged ones are in \`${folder}\`.`),
  ];
}

/** `lockFile` can't be read, so nobody knows which device it names. */
export function unknownWriterText(lockFile: string): string {
  return `Version history paused: another device might be saving versions too. Stop Nido on your other devices, then delete \`${lockFile}\`.`;
}

/** Shown when a monitor on another computer holds `writer.lock`. */
export function otherWriterText(deviceName: string | null): string {
  if (deviceName === null) {
    return "Versions are already being saved on another device. To save them here instead, stop Nido on that device.";
  }
  return `Versions are already being saved on \`${deviceName}\`. To save them here instead, stop Nido on \`${deviceName}\`.`;
}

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
export function firstVersionQuestion(estimatedBytes: number, freeBytes: number | null): string {
  const free = freeBytes === null ? "" : ` You have ${sizeText(freeBytes, "down")} free.`;
  return `The first version needs up to ${sizeText(estimatedBytes, "up")}.${free} Continue?`;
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
