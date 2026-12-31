/** Texts about version history that nobody approved yet. Once one is, it moves to `history-texts.ts`. */
import { MINIMUM_GIT_VERSION } from "../git/git-program.js";
import type { NestSettingsErrorCode } from "./nest-history-settings.js";
import { sizeText } from "./size-text.js";

const MINIMUM_GIT = MINIMUM_GIT_VERSION.split(".").slice(0, 2).join(".");
const PAUSED = "Version history paused:";
const CANNOT_WRITE = `${PAUSED} the background monitor can't write to \`.nido/versioning\` in your Home. Give its account access to continue.`;

const PAUSES: ReadonlyMap<string, string> = new Map([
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

/** For a pause that `historyPauseText` doesn't know. Null for failures that can pass by themselves. */
export function proposedPauseText(code: string): string | null {
  return PAUSES.get(code) ?? null;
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
  /** When the system can't tell how much space is free. */
  questionWithoutFreeSpace: (bytes: number) =>
    `The first version needs up to ${sizeText(bytes, "up")}. Continue?`,
  /** Asking needs a terminal, and there is none. */
  noTerminal: (bytes: number, command: string) =>
    `Unable to turn on version history: confirmation requires a terminal. The first version needs up to ${sizeText(bytes, "up")}. Run \`${command}\` to turn it on without asking.`,

  savingSoon: "There are unsaved changes, saving soon.",

  otherAccountSaves: "Versions are being saved by another account on this computer.",
  namelessWriter:
    "Versions are already being saved on another device. To save them here instead, stop Nido on that device.",
  unreadableWriter:
    "Version history paused: unable to tell whether another device is saving. Stop Nido on your other devices, then delete `.nido/versioning/writer.lock` in your Home.",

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
