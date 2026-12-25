import { describe, expect, it, test } from "bun:test";
import {
  deleteQuestionText,
  restoreNameTakenText,
  trashExpiresAt,
  trashExpirySentence,
  trashRetentionLine,
  trashTimeLeft,
} from "./trash-text";

describe("restoreNameTakenText", () => {
  it("names the folder the item goes back to", () => {
    expect(restoreNameTakenText("inbox/draft-letter")).toBe(
      "“draft-letter” already exists in `inbox`.",
    );
    expect(restoreNameTakenText("areas/notes/plan.md")).toBe(
      "“plan.md” already exists in `areas/notes`.",
    );
  });

  it("says the Nest's top folder for an item from the top", () => {
    expect(restoreNameTakenText("todo.txt")).toBe(
      "“todo.txt” already exists in the Nest's top folder.",
    );
  });
});

describe("deleteQuestionText", () => {
  const file = { kind: "file", items: null, versionHistory: null } as const;
  const folder = (items: number) => ({ kind: "container", items, versionHistory: null }) as const;

  it("names a file, and a Page, as one item, written as the client shows it", () => {
    expect(deleteQuestionText("“boarding-pass.pdf”", file)).toBe(
      "This will permanently delete “boarding-pass.pdf”.",
    );
    expect(deleteQuestionText("`inbox/trip-plan`", { ...file, kind: "page" })).toBe(
      "This will permanently delete `inbox/trip-plan`.",
    );
  });

  it("counts what a folder holds, with its own words for 0 and 1", () => {
    expect(deleteQuestionText("“receipts”", folder(14))).toBe(
      "This will permanently delete the “receipts” folder and all of its (14) items.",
    );
    expect(deleteQuestionText("“receipts”", folder(1))).toBe(
      "This will permanently delete the “receipts” folder and its (1) item.",
    );
    expect(deleteQuestionText("“receipts”", folder(0))).toBe(
      "This will permanently delete the “receipts” folder.",
    );
  });

  it("adds the version-history sentence that applies", () => {
    expect(deleteQuestionText("“boarding-pass.pdf”", { ...file, versionHistory: "kept" })).toBe(
      "This will permanently delete “boarding-pass.pdf”. You can still find earlier versions in this Nest's version history.",
    );
    expect(deleteQuestionText("“receipts”", { ...folder(14), versionHistory: "deleted-too" })).toBe(
      "This will permanently delete the “receipts” folder and all of its (14) items. The version history for this folder will be deleted too.",
    );
  });
});

const NOW = new Date("2026-12-11T12:00:00.000Z");
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("trashExpiresAt", () => {
  test("adds the time in trash to `trashedAt`", () => {
    expect(trashExpiresAt(NOW.toISOString(), "30-days")).toBe(at(30 * DAY));
    expect(trashExpiresAt(NOW.toISOString(), { amount: 12, unit: "hours" })).toBe(at(12 * HOUR));
  });

  test("is null for Never, and for a missing or unreadable `trashedAt`", () => {
    expect(trashExpiresAt(NOW.toISOString(), "never")).toBeNull();
    expect(trashExpiresAt(null, "30-days")).toBeNull();
    expect(trashExpiresAt("yesterday", "30-days")).toBeNull();
  });
});

describe("trashTimeLeft", () => {
  test("rounds up in its largest unit", () => {
    expect(trashTimeLeft(at(12 * DAY + 4 * HOUR), NOW)).toEqual({
      text: "13d",
      spoken: "13 days",
      overdue: false,
    });
    expect(trashTimeLeft(at(4 * HOUR + MINUTE), NOW)).toMatchObject({
      text: "5h",
      spoken: "5 hours",
    });
    expect(trashTimeLeft(at(39 * MINUTE + 1_000), NOW)).toMatchObject({
      text: "40m",
      spoken: "40 minutes",
    });
  });

  test("reads each boundary in its own unit", () => {
    const text = (ms: number) => trashTimeLeft(at(ms), NOW)?.text;
    // Trashed a moment ago under 30 days.
    expect(text(30 * DAY - 1_000)).toBe("30d");
    expect(text(30 * DAY)).toBe("30d");
    expect(text(DAY + 1)).toBe("2d");
    expect(text(DAY)).toBe("1d");
    expect(text(23 * HOUR)).toBe("23h");
    expect(text(HOUR + 1)).toBe("2h");
    expect(text(HOUR)).toBe("1h");
    expect(text(59 * MINUTE)).toBe("59m");
    expect(text(MINUTE + 1)).toBe("2m");
    expect(text(MINUTE)).toBe("1m");
    expect(text(MINUTE - 1)).toBe("<1m");
    expect(text(1)).toBe("<1m");
  });

  test("reads in the next unit when rounding up reaches it", () => {
    expect(trashTimeLeft(at(23 * HOUR + 30 * MINUTE), NOW)).toMatchObject({
      text: "1d",
      spoken: "1 day",
    });
    expect(trashTimeLeft(at(DAY - 1), NOW)?.text).toBe("1d");
    expect(trashTimeLeft(at(59 * MINUTE + 30_000), NOW)).toMatchObject({
      text: "1h",
      spoken: "1 hour",
    });
    expect(trashTimeLeft(at(HOUR - 1), NOW)?.text).toBe("1h");
  });

  test("speaks one of each in the singular", () => {
    expect(trashTimeLeft(at(DAY), NOW)?.spoken).toBe("1 day");
    expect(trashTimeLeft(at(HOUR), NOW)?.spoken).toBe("1 hour");
    expect(trashTimeLeft(at(MINUTE), NOW)?.spoken).toBe("1 minute");
  });

  test("reads under a minute as <1m, and a time that's up as overdue", () => {
    expect(trashTimeLeft(at(59_000), NOW)).toEqual({
      text: "<1m",
      spoken: "less than 1 minute",
      overdue: false,
    });
    expect(trashTimeLeft(at(0), NOW)).toEqual({
      text: "Overdue",
      spoken: "Overdue for deletion",
      overdue: true,
    });
    expect(trashTimeLeft(at(-DAY), NOW)?.overdue).toBe(true);
  });

  test("is null with no `expiresAt`", () => {
    expect(trashTimeLeft(null, NOW)).toBeNull();
  });
});

describe("trashExpirySentence", () => {
  test("says when the item will be deleted, in whole words", () => {
    expect(trashExpirySentence(at(12 * DAY + HOUR), NOW)).toBe(
      "It will be deleted permanently in 13 days.",
    );
    expect(trashExpirySentence(at(30_000), NOW)).toBe(
      "It will be deleted permanently in less than 1 minute.",
    );
    expect(trashExpirySentence(at(-MINUTE), NOW)).toBe("It was due to be deleted permanently.");
    expect(trashExpirySentence(null, NOW)).toBeNull();
  });
});

describe("trashRetentionLine", () => {
  test("names the time in trash, or says items stay with Never", () => {
    expect(trashRetentionLine("30-days")).toBe(
      "Items are deleted permanently after 30 days in the trash.",
    );
    expect(trashRetentionLine("1-year")).toBe(
      "Items are deleted permanently after 1 year in the trash.",
    );
    expect(trashRetentionLine({ amount: 12, unit: "hours" })).toBe(
      "Items are deleted permanently after 12 hours in the trash.",
    );
    expect(trashRetentionLine("never")).toBe("Items stay in the trash until you delete them.");
  });
});
