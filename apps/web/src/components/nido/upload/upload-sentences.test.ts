import { describe, expect, it } from "vitest";
import {
  clashWords,
  failureMessages,
  forOthersLabel,
  incomplete,
  nameList,
  uploaded,
  uploading,
} from "./upload-sentences";

describe("upload sentences", () => {
  it("lists up to three names, then how many more", () => {
    expect(nameList(["a"])).toBe("“a”");
    expect(nameList(["a", "b"])).toBe("“a” and “b”");
    expect(nameList(["a", "b", "c"])).toBe("“a”, “b” and “c”");
    // Never "and 1 more": the fourth name takes no more room than that.
    expect(nameList(["a", "b", "c", "d"])).toBe("“a”, “b”, “c” and “d”");
    expect(nameList(["a", "b", "c", "d", "e", "f"])).toBe("“a”, “b”, “c” and 3 more");
  });

  it("names one item and counts several", () => {
    expect(uploading(["report.pdf"], "Docs")).toBe("Uploading “report.pdf” to “Docs”…");
    expect(uploaded(["a", "b", "c"], "Docs")).toBe("Uploaded 3 items to “Docs”");
  });

  it("says what didn't land and why, one sentence per reason", () => {
    expect(
      incomplete(
        ["a.txt", "b.txt", "photos", "notes.md", "c.txt"],
        ["a.txt", "b.txt", "c.txt"],
        [
          { name: "photos", reason: "disk-full", code: "ENOSPC" },
          { name: "notes.md", reason: "disk-full", code: "ENOSPC" },
        ],
      ),
    ).toBe("3 of 5 items uploaded. “photos” and “notes.md” didn't: the disk is full.");
    expect(
      incomplete(
        ["a.txt", "photos", "notes.md", "late.txt"],
        ["a.txt"],
        [
          { name: "photos", reason: "in-use" },
          { name: "notes.md", reason: "other", code: "EIO" },
        ],
      ),
    ).toBe(
      "1 of 4 items uploaded. “photos” didn't: something has the file open. “notes.md” didn't: something went wrong (EIO). “late.txt” didn't: the upload stopped first.",
    );
  });

  it("names a Merge's folder once, however many of its files were left out", () => {
    const leftOut = (path: string) => ({
      name: "photos",
      reason: "folder-in-place" as const,
      path: `Docs/photos/${path}`,
    });
    expect(
      incomplete(["photos", "notes.md"], ["notes.md"], ["a", "b", "c", "d", "e"].map(leftOut)),
    ).toBe("1 of 2 items uploaded. “photos” didn't: a folder has the name of a file in it.");
  });

  it("leaves Core's own sentences to failureMessages, once each", () => {
    const busy = "Unable to move `Docs/photos/a.jpg` to trash: it is being used by another app.";
    const failed = [
      { name: "budget.xlsx", reason: "other" as const, message: busy },
      { name: "photos", reason: "other" as const, partial: true as const, message: busy },
      { name: "notes.md", reason: "disk-full" as const, code: "ENOSPC" },
    ];
    expect(incomplete(["budget.xlsx", "photos", "notes.md"], [], failed)).toBe(
      "0 of 3 items uploaded. “notes.md” didn't: the disk is full.",
    );
    expect(failureMessages(failed)).toEqual([busy]);
  });

  it("names what's there in one line, and offers Merge only when a folder meets a folder", () => {
    const folder = { name: "photos", existing: "folder" as const, keepBothName: "photos (2)" };
    expect(clashWords(folder, "folder")).toEqual({
      title: "Folder already exists",
      line: "“photos” already exists here.",
      merge: true,
    });
    expect(clashWords(folder, "file")).toMatchObject({
      title: "Folder already exists",
      merge: false,
    });
    const file = { name: "report.pdf", existing: "file" as const, keepBothName: "report (2).pdf" };
    expect(clashWords(file, "file")).toEqual({
      title: "File already exists",
      line: "“report.pdf” already exists here.",
      merge: false,
    });
    expect(forOthersLabel(2)).toBe("Apply to all 3");
  });
});
