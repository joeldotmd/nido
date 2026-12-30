import type { ApiErrorBody, TrashRefusal } from "@nido/core/content-contract";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import { trashError } from "./trash-sentences";

const refused = (details: ApiErrorBody["error"], status = 409) =>
  new ApiError("conflict", status, { message: "Core's sentence.", ...details }, "");

const at = "docs/notes";
const nestName = "Personal";
const says = (code: string, refusal: Partial<TrashRefusal>) =>
  trashError(refused({ code, refusal: { action: "trash", path: at, ...refusal } }), null, {
    nestName,
  });

describe("trashError", () => {
  it.each<[string, Partial<TrashRefusal>, string]>([
    ["not-found", {}, "`docs/notes` couldn't be found here."],
    ["not-in-trash", {}, "`docs/notes` couldn't be found in the trash."],
    ["not-in-trash", { path: null }, "This item couldn't be found in the trash."],
    ["busy", {}, "Another move or upload is using `docs/notes`."],
    [
      "busy",
      { action: "restore" },
      "Another move or upload is using the original location of `docs/notes`.",
    ],
    ["not-permitted", { systemCode: "EBUSY" }, "`docs/notes` is in use."],
    [
      "not-permitted",
      { action: "restore", systemCode: "EBUSY" },
      "The item or its original location is in use.\n`docs/notes`",
    ],
    [
      "not-permitted",
      { action: "restore", systemCode: "EACCES" },
      "You don't have permission to restore `docs/notes`.",
    ],
    [
      "not-permitted",
      { systemCode: "EACCES" },
      "You don't have permission to move `docs/notes` to trash.",
    ],
    [
      "not-permitted",
      { action: "delete", systemCode: "EPERM" },
      "You don't have permission to delete `docs/notes`.",
    ],
    [
      "no-free-name",
      { action: "restore", restoredPath: "docs/notes (restored).txt" },
      "The name `docs/notes (restored).txt` and all its numbered alternatives are taken.",
    ],
    [
      "name-taken",
      { action: "restore" },
      "“notes” couldn’t be restored because an item with that name already exists in `docs`.",
    ],
    [
      "name-taken",
      { action: "restore", path: "notes" },
      "“notes” couldn’t be restored because an item with that name already exists in Personal.",
    ],
    [
      "not-confirmed",
      { action: "delete", path: null },
      "Choose Delete again and confirm that you want to delete this item.",
    ],
    ["not-confirmed", { action: "empty", path: null }, "Confirm that you want to empty the trash."],
    ["nest-top", { path: "." }, "You can't move a Nest to trash."],
    ["nest-top", { action: "delete", path: "." }, "You can't delete a Nest from here."],
    ["other-drive", {}, "You can't move `docs/notes` to trash because it's on another drive."],
    [
      "other-drive",
      { action: "restore" },
      "You can't restore `docs/notes` because its original location is on another drive.",
    ],
    ["outside-root", { reason: "outside-nest" }, "`docs/notes` is outside this Nest."],
    [
      "outside-root",
      { reason: "not-a-folder" },
      "Part of the path to `docs/notes` isn’t a folder.",
    ],
    [
      "outside-root",
      { reason: "symlink" },
      "The path to `docs/notes` goes through a symbolic link.",
    ],
    [
      "outside-root",
      { reason: "nest-symlink" },
      "The path to this Nest goes through a symbolic link.\n`docs/notes`",
    ],
    [
      "outside-root",
      { reason: "nest-not-a-folder" },
      "The path to this Nest doesn't lead to a folder.\n`docs/notes`",
    ],
    ["no-nido-folder", {}, "This Nest has no “.nido” folder.\n`docs/notes`"],
    [
      "trash-damaged",
      {},
      "The trash can't be used because `.nido/trash` isn't a folder. Check the file or link there before removing it.\n`docs/notes`",
    ],
    ["failed", { reason: "trash-folder" }, "The trash folder couldn't be prepared.\n`docs/notes`"],
    [
      "failed",
      { reason: "trash-folder", systemCode: "ENOENT" },
      "The trash folder couldn't be prepared.\n`docs/notes`",
    ],
    [
      "failed",
      { action: "restore", reason: "original-folder" },
      "The original folder for `docs/notes` couldn't be prepared.",
    ],
    ["failed", {}, "`docs/notes` couldn't be moved to trash."],
    [
      "failed",
      { action: "restore" },
      "`docs/notes` couldn't be restored to its original location.",
    ],
    ["failed", { action: "delete" }, "`docs/notes` couldn't be deleted."],
    ["failed", { systemCode: "EIO" }, "The drive reported an error.\n`docs/notes`"],
    ["failed", { systemCode: "ENOSPC" }, "The disk is full.\n`docs/notes`"],
    ["failed", { systemCode: "EROFS" }, "The file system is read-only.\n`docs/notes`"],
    ["failed", { systemCode: "E123" }, "The file system reported an error (`E123`).\n`docs/notes`"],
    [
      "failed",
      { systemCode: "ELOOP" },
      "The path to `docs/notes` goes through too many symbolic links.",
    ],
    ["failed", { systemCode: "EMFILE" }, "Too many files are open.\n`docs/notes`"],
  ])("formats the message for %s with details %o", (code, refusal, sentence) => {
    expect(says(code, refusal)).toBe(sentence);
  });

  it("warns that some items may already be gone when folder deletion stops partway", () => {
    const partial = { action: "delete", partial: true } as const;
    const warning = "Some items inside it may already have been deleted.";
    expect(says("not-permitted", { ...partial, systemCode: "EBUSY" })).toBe(
      `\`docs/notes\` is in use. ${warning}`,
    );
    expect(says("failed", partial)).toBe(`\`docs/notes\` couldn't be deleted. ${warning}`);
    expect(says("failed", { ...partial, systemCode: "EIO" })).toBe(
      `The drive reported an error. ${warning}\n\`docs/notes\``,
    );
  });

  it("reports how many items Empty trash deleted before it stopped", () => {
    const stopped = (deleted: number) =>
      says("not-permitted", { action: "empty", systemCode: "EACCES", deleted });
    expect(stopped(0)).toBe(
      "You don't have permission to delete `docs/notes`. No items were deleted in full.",
    );
    expect(stopped(1)).toBe(
      "You don't have permission to delete `docs/notes`. 1 item was deleted before the error.",
    );
    expect(stopped(2)).toBe(
      "You don't have permission to delete `docs/notes`. 2 items were deleted before the error.",
    );
  });

  it("uses the path from the page when the API omits it", () => {
    const refusal: TrashRefusal = { action: "restore", path: null };
    expect(trashError(refused({ code: "not-in-trash", refusal }), at, { nestName })).toBe(
      "`docs/notes` couldn't be found in the trash.",
    );
  });

  it("names the protected folder for items inside it and says the folder itself is protected", () => {
    const inside = { folder: ".git", path: ".git/config" };
    expect(
      trashError(refused({ code: "protected", protectedPath: inside }), null, { nestName }),
    ).toBe("`.git/config` is inside the protected folder “.git”.");
    const itself = { folder: ".git", path: "code/app/.git" };
    expect(
      trashError(refused({ code: "protected", protectedPath: itself }), null, { nestName }),
    ).toBe("The folder `code/app/.git` is protected.");
  });

  it("distinguishes a failed move to trash from a restore that failed after the move", () => {
    const busy = { action: "trash", path: at, systemCode: "EBUSY" } as const;
    const replace = { nestName, replacing: true };
    expect(trashError(refused({ code: "not-permitted", refusal: busy }), null, replace)).toBe(
      "The existing item `docs/notes` is in use and couldn't be moved to trash.",
    );
    const full = { action: "restore", path: at, systemCode: "ENOSPC" } as const;
    expect(
      trashError(refused({ code: "failed", refusal: full, replaced: true }), null, replace),
    ).toBe("The disk is full. The existing item was moved to trash.\n`docs/notes`");
  });

  it("falls back to the original error message when no Web message applies", () => {
    expect(trashError(refused({ code: "reading-stale" }), at, { nestName })).toBe(
      "Core's sentence.",
    );
    expect(says("new-code", {})).toBe("Core's sentence.");
    expect(trashError(new Error("offline"), at, { nestName })).toBe("offline");
  });
});
