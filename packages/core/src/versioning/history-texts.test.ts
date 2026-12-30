import { expect, test } from "bun:test";
import { historyNoticeText, historyPauseText, otherWriterText } from "./history-texts.js";

test("each code has its approved text, or none", () => {
  expect(historyPauseText("storage-full")).toBe(
    "Version history paused: not enough disk space. Free up at least 500 MB to continue.",
  );
  expect(historyPauseText("settings-mistake")).toBe(
    "Version history paused: there's a mistake in `versionHistory` in `.nido/nest.json`. Saving continues once it's fixed.",
  );
  expect(historyPauseText("private-folder-missing")).toBeNull();
  expect(historyNoticeText("move-stuck")).toEqual([
    "This move is taking longer than usual. Its files won't be saved until it finishes.",
    "If it's stuck, run `nido web restart`, then `nido recover`.",
  ]);
  expect(historyNoticeText("change-stuck")).toBeNull();
  expect(otherWriterText("studio")).toBe(
    "Versions are already being saved on `studio`. To save them here instead, stop Nido on `studio`.",
  );
});
