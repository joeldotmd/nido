import { describe, expect, test } from "bun:test";
import type { SettingsEdit } from "./settings-edits.js";
import { SettingsError } from "./settings-errors.js";
import { checkSourceLimits } from "./settings-limits.js";

const WARN = "source.warnAboveMB";
const DOWNLOAD_ONLY = "source.downloadOnlyAboveMB";

function refusal(edit: Partial<SettingsEdit>, warn: number, downloadOnly: number): string | null {
  try {
    checkSourceLimits(
      { set: [], unset: [], ...edit },
      { [WARN]: warn, [DOWNLOAD_ONLY]: downloadOnly },
    );
  } catch (error) {
    if (error instanceof SettingsError && error.code === "invalid-edit") return error.message;
    throw error;
  }
  return null;
}

describe("checkSourceLimits", () => {
  test("refuses a Download-only limit below the warning limit, and the other way round", () => {
    expect(refusal({ set: [[DOWNLOAD_ONLY, 4]] }, 5, 4)).toBe(
      "Unable to set source.downloadOnlyAboveMB lower than the warning limit (5 MB).",
    );
    expect(refusal({ set: [[WARN, 60]] }, 60, 50)).toBe(
      "Unable to set source.warnAboveMB higher than the Download-only limit (50 MB).",
    );
  });

  test("allows equal limits and ordered limits", () => {
    expect(refusal({ set: [[DOWNLOAD_ONLY, 5]] }, 5, 5)).toBeNull();
    expect(refusal({ set: [[WARN, 50]] }, 50, 50)).toBeNull();
    expect(refusal({ set: [[WARN, 1]] }, 1, 50)).toBeNull();
  });

  test("judges setting both at once on the resulting pair", () => {
    const both: Array<[typeof WARN | typeof DOWNLOAD_ONLY, number]> = [
      [WARN, 60],
      [DOWNLOAD_ONLY, 70],
    ];
    expect(refusal({ set: both }, 60, 70)).toBeNull();
    expect(
      refusal(
        {
          set: [
            [WARN, 80],
            [DOWNLOAD_ONLY, 70],
          ],
        },
        80,
        70,
      ),
    ).toBe("Unable to set source.downloadOnlyAboveMB lower than the warning limit (80 MB).");
  });

  test("refuses an unset whose default would cross the pair", () => {
    expect(refusal({ unset: [DOWNLOAD_ONLY] }, 60, 50)).toBe(
      "Unable to unset source.downloadOnlyAboveMB: its default (50 MB) is lower than the warning limit (60 MB).",
    );
    expect(refusal({ unset: [WARN] }, 5, 3)).toBe(
      "Unable to unset source.warnAboveMB: its default (5 MB) is higher than the Download-only limit (3 MB).",
    );
    expect(refusal({ unset: [WARN] }, 5, 50)).toBeNull();
  });

  test("never refuses an edit that touches neither limit, whatever the pair", () => {
    expect(
      refusal({ set: [["files.hideDotfiles", true]], unset: ["appearance.theme"] }, 60, 40),
    ).toBeNull();
  });
});
