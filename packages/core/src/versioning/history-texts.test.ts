import { expect, test } from "bun:test";
import * as texts from "./history-texts.js";

const { historyNoticeText, historyPauseText, otherWriterText } = texts;
const GB = 1024 ** 3;

test("each code has its approved text, or none", () => {
  expect(historyPauseText("storage-full")).toBe(
    "Version history paused: not enough disk space. Free up at least 500 MB to continue.",
  );
  expect(historyPauseText("settings-mistake")).toBe(
    "Version history paused: `versionHistory` in `.nido/nest.json` has errors. Fix them to continue.",
  );
  expect(historyPauseText("git-missing")).toBe(
    "Version history paused: Git isn't installed on this computer. Install Git 2.32 or newer to continue.",
  );
  expect(historyPauseText("git-too-old")).toBe(
    "Version history paused: the Git version installed needs to be updated. Update Git to version 2.32 or newer to continue.",
  );
  expect(historyPauseText("read-only")).toBe(
    "Version history paused: the disk with your Home is read-only. Make it writable to continue.",
  );
  expect(historyPauseText("private-folder-missing")).toBeNull();
  expect(historyNoticeText("move-stuck")).toEqual([
    "This move is taking longer than usual. Its files won't be saved until it finishes.",
    "If it's stuck, run `nido web restart`, then `nido recover`.",
  ]);
  expect(historyNoticeText("change-stuck")?.[0]).toStartWith("This change is taking longer");
  expect(historyNoticeText("later")).toBeNull();
  expect(otherWriterText("studio")).toBe(
    "Versions are already being saved on `studio`. To save them here instead, stop Nido on `studio`.",
  );
});

test("the approved texts, with real numbers and the right singular", () => {
  const all = { files: 11_544, bytes: 1.4 * GB };
  expect(`${texts.historyOnText("Personal")} ${texts.firstVersionText(all)}`).toBe(
    "Version history is on for `Personal`. Saving the first version: 11,544 files (1.4 GB).",
  );
  expect(texts.firstVersionText({ files: 1, bytes: 1024 })).toBe(
    "Saving the first version: 1 file (1 KB).",
  );
  expect(texts.firstVersionQuestion(1.4 * GB, 7.4 * GB)).toBe(
    "The first version needs up to 1.4 GB. You have 7.4 GB free. Continue?",
  );
  expect(texts.noRoomForFirstVersionText(5 * GB)).toBe(
    "Unable to turn on version history: not enough disk space. Free up at least 5 GB, then try again.",
  );
  expect(texts.historyOffText("Personal")).toBe("Version history is off for `Personal`.");
  expect(texts.turnedOffText("Personal")).toBe(
    "Version history is off for `Personal`. Your existing versions won't be deleted.",
  );
  expect(texts.ownRepositoriesText(1, true)).toBe(
    "1 folder isn't being saved because it has its own Git repository:",
  );
  expect(texts.allSavedText("3 minutes")).toBe("All changes saved 3 minutes ago.");
  expect(texts.unsavedText(1)).toBe("There are unsaved changes, saving in about 1 minute.");
  expect(texts.unsavedText(2)).toBe("There are unsaved changes, saving in about 2 minutes.");
  const progress = { files: 4200, totalFiles: 11_544, bytes: 0.5 * GB, totalBytes: 1.4 * GB };
  expect(texts.firstVersionProgressText(progress)).toBe(
    "Saving the first version: 4,200 of 11,544 files (0.5 of 1.4 GB).",
  );
  expect(texts.MONITOR_STOPPED_TEXT).toBe(
    "Version history paused: the background monitor isn't running. Run `nido daemon restart` to continue.",
  );
  const command = "nido versions status --excluded";
  expect(texts.excludedPagesText(41, command)).toBe(
    "41 pages aren't being saved because a `.gitignore` file excludes them. Run `nido versions status --excluded` to see them.",
  );
  expect(texts.excludedPagesText(1, command)).toBe(
    "1 page isn't being saved because a `.gitignore` file excludes it. Run `nido versions status --excluded` to see it.",
  );
  expect(texts.historyLargeText("Personal", 5.2 * GB, 5 * GB)).toBe(
    "Saved versions of `Personal` are using 5.2 GB of disk space, more than your 5 GB warning limit.",
  );
  expect(texts.noRoomToPackText("Personal", 2.1 * GB)).toBe(
    "Unable to compress the saved versions of `Personal` because there's not enough disk space. Free up at least 2.1 GB.",
  );
  expect(texts.forgottenWriterText("studio")).toBe(
    "No longer using `studio`? Delete `.nido/versioning/writer.lock`.",
  );
});

test("a file or folder without access names who can fix it", () => {
  const what = "turn on version history";
  expect(texts.nestFileDeniedText(what, "change", "joel")).toBe(
    "Unable to turn on version history: your account can't change `.nido/nest.json`. Run the command again as `joel`, who owns the file.",
  );
  expect(texts.nestFileDeniedText(what, "read", null)).toBe(
    "Unable to turn on version history: your account can't read `.nido/nest.json`. Check the file's permissions, then run the command again.",
  );
  expect(texts.nestFileBusyText(what)).toBe(
    "Unable to turn on version history: another program is changing `.nido/nest.json`. Run the command again in a few seconds.",
  );
  expect(texts.filesUnreadableText(1, null, true)).toBe(
    "1 file isn't being saved because the background monitor can't read it. Check its permissions:",
  );
});
