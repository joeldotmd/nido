/** Texts about version history that nobody approved yet. Once one is, it moves to `history-texts.ts`. */
import { MINIMUM_GIT_VERSION } from "../git/git-program.js";
import type { NestSettingsErrorCode } from "./nest-history-settings.js";
import { sizeText } from "./size-text.js";

const MINIMUM_GIT = MINIMUM_GIT_VERSION.split(".").slice(0, 2).join(".");
const PAUSED = "Version history paused:";
const INSTALL_GIT = `Install Git ${MINIMUM_GIT} or newer to continue.`;
const CANNOT_WRITE = `${PAUSED} the background monitor can't write to \`.nido/versioning\` in your Home. Give its account access to continue.`;

const PAUSES: ReadonlyMap<string, string> = new Map([
  ["git-missing", `${PAUSED} Git isn't installed on this computer. ${INSTALL_GIT}`],
  ["git-placeholder", `${PAUSED} Git isn't installed on this computer. ${INSTALL_GIT}`],
  [
    "git-too-old",
    `${PAUSED} Git on this computer is too old. Update it to version ${MINIMUM_GIT} or newer to continue.`,
  ],
  ["read-only", CANNOT_WRITE],
  ["write-denied", CANNOT_WRITE],
  ["wrong-owner", CANNOT_WRITE],
  [
    "folder-invalid",
    `${PAUSED} there's a file or link in \`.nido/versioning\` where a folder should be. Move it somewhere else to continue.`,
  ],
  [
    "read-denied",
    `${PAUSED} the background monitor can't open all folders it needs. Give its account access to your Home to continue.`,
  ],
  [
    "nest-invalid",
    `${PAUSED} \`.nido/nest.json\` is missing or has errors. Restore or fix it to continue.`,
  ],
  [
    "home-invalid",
    `${PAUSED} \`.nido/home.json\` in your Home is missing or can't be used. Restore it to continue.`,
  ],
]);

/** For every pause without an approved text. The rest are failures that can pass by themselves. */
export function proposedPauseText(code: string): string {
  return PAUSES.get(code) ?? `${PAUSED} the last save didn't work. Trying again soon.`;
}

/** Each entry goes on a line of its own. Null for a code that nobody knows. */
export function proposedNoticeText(code: string, place = ""): readonly string[] | null {
  if (code === "change-stuck") {
    return [
      "This change is taking longer than usual. Its files won't be saved until it finishes.",
      "If it's stuck, run `nido web restart`, then `nido recover`.",
    ];
  }
  if (code === "settings-unreadable") {
    return [
      "`.nido/nest.json` can't be read, so the last version history settings still apply. Fix the file to use your changes.",
    ];
  }
  if (code === "history-set-aside") {
    return [
      `The version history was damaged, so a new one was started. The old one is in \`.nido/versioning/${place}\` in your Home.`,
    ];
  }
  if (code === "files-unreadable") {
    return [
      "Some files can't be read, so their latest changes aren't saved. Give the background monitor's account access to them.",
    ];
  }
  return null;
}

export const proposedText = {
  alreadyOn: (nestName: string) => `Version history is already on for \`${nestName}\`.`,
  alreadyOff: (nestName: string) => `Version history is already off for \`${nestName}\`.`,
  ownGit: (nestName: string) =>
    `\`${nestName}\` also has its own Git repository. Version history works separately and doesn't change it.`,
  /** When the system can't tell how much space is free. */
  questionWithoutFreeSpace: (bytes: number) =>
    `The first version needs up to ${sizeText(bytes, "up")}. Continue?`,
  /** Asking needs a terminal, and there is none. */
  noTerminal: (bytes: number, command: string) =>
    `Unable to turn on version history: confirmation requires a terminal. The first version needs up to ${sizeText(bytes, "up")}. Run \`${command}\` to turn it on without asking.`,

  /** On, but the monitor hasn't told anything yet. That takes a few seconds. */
  starting: "The first version will be saved soon.",
  savingNow: "There are unsaved changes, saving now.",
  savingSoon: "There are unsaved changes, saving soon.",

  monitorNotInstalled:
    "Version history paused: the background monitor isn't installed. Run `nido daemon install` to continue.",
  otherAccountSaves: "Versions are being saved by another account on this computer.",
  namelessWriter:
    "Versions are already being saved on another device. To save them here instead, stop Nido on that device.",
  unreadableWriter:
    "Version history paused: unable to tell whether another device is saving. Stop Nido on your other devices, then delete `.nido/versioning/writer.lock` in your Home.",

  repositories: (count: number) =>
    count === 1
      ? "1 folder isn't being saved because it has its own Git repository."
      : `${count.toLocaleString("en-US")} folders aren't being saved because they have their own Git repositories.`,
  excludedBy: (file: string) => `Excluded by \`${file}\`:`,
  noExcludedPages: (nestName: string) =>
    `No pages in \`${nestName}\` are excluded by a \`.gitignore\` file.`,

  outsideNest: (what: string) =>
    `Unable to ${what}: the current path isn't inside a registered Nido Nest.`,
  nestUnreadable: (what: string) =>
    `Unable to ${what}: \`.nido/nest.json\` is missing or has errors. Fix it, then try again.`,
  settingsRefused: (what: string, code: NestSettingsErrorCode) =>
    `Unable to ${what}: ${
      {
        invalid: "`.nido/nest.json` has errors. Fix them, then try again.",
        denied:
          "this account can't change `.nido/nest.json`. Check the file's permissions, then try again.",
        busy: "`.nido/nest.json` is being changed by another program. Try again in a moment.",
      }[code]
    }`,
};
