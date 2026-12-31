import type { ApiErrorBody, UploadFailureReason, UploadRefusal } from "@nido/core/content-contract";
import { ApiError } from "@/api/api-client";
import { describe, expect, it } from "vitest";
import {
  clashWords,
  failureMessages,
  forOthersLabel,
  incomplete,
  nameList,
  uploaded,
  uploadedReplacing,
  uploadError,
  uploading,
} from "./upload-sentences";

const kinds = new Map<string, "file" | "folder">([["photos", "folder"]]);

describe("upload sentences", () => {
  it("lists up to three names, then how many more", () => {
    expect(nameList(["a"])).toBe("“a”");
    expect(nameList(["a", "b"])).toBe("“a” and “b”");
    expect(nameList(["a", "b", "c"])).toBe("“a”, “b”, and “c”");
    // Never "and 1 more": the fourth name takes no more room than that.
    expect(nameList(["a", "b", "c", "d"])).toBe("“a”, “b”, “c”, and “d”");
    expect(nameList(["a", "b", "c", "d", "e", "f"])).toBe("“a”, “b”, “c”, and 3 more");
  });

  it("names one item and counts several", () => {
    expect(uploading(["report.pdf"], "Docs")).toBe("Uploading “report.pdf” to “Docs”…");
    expect(uploaded(["a", "b", "c"], "Docs")).toBe("Uploaded 3 items to “Docs”");
  });

  it("counts replacements separately from uploaded items and describes what Undo restores", () => {
    const replacedOne = {
      name: "budget.xlsx",
      path: "inbox/budget.xlsx",
      outcome: "replaced",
    } as const;
    const created = { name: "new.txt", path: "inbox/new.txt", outcome: "created" } as const;
    const merged = { name: "photos", path: "inbox/photos", outcome: "merged" } as const;
    expect(uploadedReplacing([replacedOne], ["inbox/budget.xlsx"], "inbox")).toEqual({
      text: "Replaced “budget.xlsx” in “inbox”",
      undoneText: "Restored `inbox/budget.xlsx`",
    });
    expect(uploadedReplacing([replacedOne, created], ["inbox/budget.xlsx"], "inbox")).toEqual({
      text: "Uploaded 2 items to “inbox”, replacing 1 existing item",
      undoneText: "Restored `inbox/budget.xlsx`. Everything from this upload is in the trash.",
    });
    expect(
      uploadedReplacing([merged], ["inbox/photos/a.png", "inbox/photos/b.png"], "inbox"),
    ).toEqual({
      text: "Merged “photos” in “inbox”, replacing 2 items",
      undoneText: "Restored 2 items in “inbox”. Everything from this upload is in the trash.",
    });
    const says = (...args: Parameters<typeof uploadedReplacing>) => uploadedReplacing(...args).text;
    expect(says([merged], ["inbox/photos/a.png"], "inbox")).toBe(
      "Merged “photos” in “inbox”, replacing 1 item",
    );
    const two = ["inbox/budget.xlsx", "inbox/photos/a.png"];
    expect(says([replacedOne, replacedOne], two, "inbox")).toBe("Replaced 2 items in “inbox”");
    // As many replaced as uploaded, but the folder was merged.
    expect(says([replacedOne, merged], two, "inbox")).toBe(
      "Uploaded 2 items to “inbox”, replacing 2 existing items",
    );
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
        kinds,
      ),
    ).toBe(
      "3 of 5 items uploaded. The disk is full. “photos” and “notes.md” couldn’t be uploaded.",
    );
    expect(
      incomplete(
        ["a.txt", "photos", "notes.md", "late.txt"],
        ["a.txt"],
        [
          { name: "photos", reason: "in-use" },
          { name: "notes.md", reason: "other", code: "EIO" },
        ],
        kinds,
      ),
    ).toBe(
      "1 of 4 items uploaded. “photos” is in use. The drive reported an error while uploading “notes.md”. The upload stopped before it reached “late.txt”.",
    );
  });

  it("names both skipped files and the folder in its place", () => {
    const failed = ["Docs/photos/notes", "Docs/photos/trip/map"].map((path) => ({
      name: "photos",
      reason: "folder-in-place" as const,
      path,
    }));
    expect(incomplete(["photos", "other.txt"], ["other.txt"], failed, kinds)).toBe(
      "1 of 2 items uploaded.",
    );
    expect(failureMessages(failed, "Personal")).toEqual([
      "A folder named “notes” already exists in `Docs/photos`.",
      "A folder named “map” already exists in `Docs/photos/trip`.",
    ]);
    expect(incomplete(["photos"], [], [{ name: "photos", reason: "folder-in-place" }], kinds)).toBe(
      "The upload didn't finish. A folder already has the same name as a file in “photos”.",
    );
    const inBoth = ["photos", "docs"].map((name) => ({ name, reason: "folder-in-place" as const }));
    expect(incomplete(["photos", "docs"], [], inBoth, kinds)).toBe(
      "0 of 2 items uploaded. A folder already has the same name as a file in “photos”. A folder already has the same name as a file in “docs”.",
    );
    expect(
      incomplete(["a"], [], [{ name: "a", reason: "folder-in-place" }], new Map([["a", "file"]])),
    ).toBe("The upload didn't finish. A folder named “a” already exists here.");
  });

  it.each([
    [3, ""],
    [4, "1 more file wasn't uploaded."],
    [5, "2 more files weren't uploaded."],
    [12, "9 more files weren't uploaded."],
  ] as const)(
    "names at most three of %i skipped files and keeps unrelated errors",
    (count, summary) => {
      const skipped = Array.from({ length: count }, (_, i) => ({
        name: "photos",
        reason: "folder-in-place" as const,
        path: `docs/photos/file${i}`,
      }));
      const other = { name: "other", reason: "other" as const, message: "Another error." };
      expect(failureMessages([...skipped, other], "Personal")).toEqual([
        ...failureMessages(skipped.slice(0, 3), "Personal"),
        "Another error.",
        ...(summary ? [summary] : []),
      ]);
    },
  );

  it("leaves Core's own sentences to failureMessages, once each", () => {
    const busy = "Unable to move `Docs/photos/a.jpg` to trash: it is being used by another app.";
    const failed = [
      { name: "budget.xlsx", reason: "other" as const, message: busy },
      { name: "photos", reason: "other" as const, partial: true as const, message: busy },
      { name: "notes.md", reason: "disk-full" as const, code: "ENOSPC" },
    ];
    expect(incomplete(["budget.xlsx", "photos", "notes.md"], [], failed, kinds)).toBe(
      "0 of 3 items uploaded. The disk is full. “notes.md” couldn’t be uploaded. Some files in “photos” may already have uploaded.",
    );
    expect(failureMessages(failed, "Personal")).toEqual([busy]);
  });

  it("shows why the existing item couldn’t move to the trash during Replace", () => {
    const refusal = { action: "trash", path: "Docs/a.jpg", systemCode: "EBUSY" } as const;
    const item = { name: "a.jpg", reason: "other", message: "Unable to move." } as const;
    expect(
      failureMessages([{ ...item, trash: { code: "not-permitted", refusal } }], "Personal"),
    ).toEqual(["The existing item `Docs/a.jpg` is in use and couldn't be moved to trash."]);
  });

  it("names a single oversized file and preserves a specific size limit from the server", () => {
    const refused = (details: { code: string; message?: string } | null) =>
      new ApiError("refused", 413, details, "Request refused.");
    expect(uploadError(refused(null), "report.pdf")).toBe("“report.pdf” is too large to upload.");
    expect(uploadError(refused(null), null)).toBe("This upload is too large.");
    const invalid = { code: "invalid-request", message: "Invalid request." };
    expect(uploadError(refused(invalid), null)).toBe("This upload is too large.");
    const limit = { code: "too-large", message: "The limit is 20 MB." };
    expect(uploadError(refused(limit), "report.pdf")).toBe("The limit is 20 MB.");
    expect(uploadError(refused({ ...limit, code: "invalid-request" }), "report.pdf")).toBe(
      "The limit is 20 MB.",
    );
  });

  it.each<[UploadFailureReason, string | undefined, string]>([
    ["disk-full", "EDQUOT", "“a” couldn't be uploaded because you've reached your storage limit."],
    ["not-allowed", "EROFS", "The file system is read-only."],
    ["not-allowed", "EACCES", "You don't have permission to upload “a” here."],
    ["not-allowed", "EPERM", "The system wouldn’t let you save “a” here."],
    ["name-too-long", undefined, "The name “a” is too long. Shorten it and try again."],
    ["other", undefined, "“a” couldn't be uploaded."],
    ["other", "E123", "“a” couldn’t be uploaded (E123)."],
  ])("explains a single upload failure for reason %s and code %s", (reason, code, sentence) => {
    expect(incomplete(["a"], [], [{ name: "a", reason, code }], kinds)).toBe(
      `The upload didn't finish. ${sentence}`,
    );
  });

  it("explains why the server refused the upload before it started", () => {
    const refused = (error: ApiErrorBody["error"] | null, status = 400) =>
      uploadError(new ApiError(status >= 500 ? "server" : "refused", status, error, ""), null);
    const because = (reason: UploadRefusal["reason"], path: string) =>
      refused({ code: "invalid-upload", message: "Core.", uploadRefusal: { reason, path } });
    expect(because("protected", ".nido")).toBe("You can't upload files to “.nido”.");
    expect(because("no-free-name", "a")).toBe("No name is available for another copy of “a”.");
    expect(because("invalid-path", "docs/a")).toBe("`docs/a` isn't a valid upload path.");
    expect(refused({ code: "item-gone", message: "Gone." }, 404)).toBe(
      "The upload folder couldn't be found.",
    );
    expect(refused({ code: "invalid-request", message: "Invalid request." })).toBe(
      "The server rejected the upload.",
    );
    expect(refused({ code: "internal-error" }, 500)).toBe("The upload couldn't be completed.");
    const unreachable = (status: number | null) =>
      uploadError(new ApiError("unreachable", status, null, "Not signed in."), null);
    expect(unreachable(null)).toBe("Unable to connect to the server.");
    expect(unreachable(401)).toBe("You’re signed out. Sign back in.");
  });

  it("names what's there in one line, and offers Merge only when a folder meets a folder", () => {
    const folder = { name: "photos", existing: "folder" as const, keepBothName: "photos (2)" };
    expect(clashWords(folder, "folder", "`docs`")).toEqual({
      title: "Folder already exists",
      line: "A folder named “photos” already exists in `docs`. Replace moves the existing item to trash.",
      merge: true,
    });
    expect(clashWords(folder, "file", "`docs`")).toMatchObject({
      title: "Folder already exists",
      merge: false,
    });
    const file = { name: "report.pdf", existing: "file" as const, keepBothName: "report (2).pdf" };
    expect(clashWords(file, "file", "Personal")).toEqual({
      title: "File already exists",
      line: "A file named “report.pdf” already exists in Personal. Replace moves the existing item to trash.",
      merge: false,
    });
    expect(forOthersLabel(2)).toBe("Apply to all 3 when possible");
  });
});
