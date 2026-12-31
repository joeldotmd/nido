import { describe, expect, test } from "bun:test";
import {
  FileBytesError,
  ItemIdentityError,
  PageRenameError,
  ProtectedContentPathError,
  TrashError,
  UndoError,
  UploadError,
  UploadIncompleteError,
} from "@nido/core";
import { errorReply } from "./error-reply.js";
import { PathLogError } from "./path-log.js";

describe("errorReply", () => {
  test("maps each item identity error to its status", () => {
    const codes = [
      ["not-identifiable", 400],
      ["item-changed", 409],
      ["catalog-busy", 503],
    ] as const;
    for (const [code, status] of codes) {
      const reply = errorReply(new ItemIdentityError(code, "Detail"));
      expect(reply.status).toBe(status);
      expect(reply.body.error.code).toBe(code);
    }
  });

  test("maps each trash error to its status, with Core's sentence", () => {
    const codes = [
      ["not-found", 404],
      ["nest-top", 400],
      ["busy", 409],
      ["other-drive", 409],
      ["trash-damaged", 409],
      ["no-nido-folder", 409],
      ["not-in-trash", 404],
      ["name-taken", 409],
      ["no-free-name", 409],
      ["not-confirmed", 400],
      ["not-permitted", 403],
      ["failed", 500],
      ["inside-trashed-folder", 409],
    ] as const;
    for (const [code, status] of codes) {
      expect(errorReply(new TrashError(code, "Sentence."))).toEqual({
        status,
        body: { error: { code, message: "Sentence." } },
      });
    }
  });

  test("returns the expected HTTP status for each undo error and preserves the Core message", () => {
    const codes = [
      ["not-found", 404],
      ["deleted", 409],
      ["changed", 409],
      ["not-in-trash", 409],
      ["other-nest", 409],
      ["unfinished", 409],
      ["too-old", 409],
      ["refused", 409],
      ["incomplete", 500],
    ] as const;
    for (const [code, status] of codes) {
      expect(errorReply(new UndoError(code, "Sentence."))).toEqual({
        status,
        body: { error: { code, message: "Sentence." } },
      });
    }
  });

  test("maps each path log refusal to 409", () => {
    for (const code of ["reading-stale", "item-gone"] as const) {
      expect(errorReply(new PathLogError(code, "Detail"))).toEqual({
        status: 409,
        body: { error: { code, message: "Detail" } },
      });
    }
  });

  test("maps a refused range to 416 invalid-range", () => {
    const { status, body } = errorReply(new FileBytesError("invalid-range", "Bad range.", 10));
    expect(status).toBe(416);
    expect(body.error.code).toBe("invalid-range");
  });

  test("answers an upload that stopped partway with what landed and what didn't", () => {
    const error = new UploadIncompleteError(
      [{ name: "a.txt", path: "docs/a.txt", outcome: "created" }],
      [{ name: "photos", reason: "disk-full", code: "ENOSPC" }],
      "upload-1",
    );
    expect(errorReply(error)).toEqual({
      status: 500,
      body: {
        error: {
          code: "upload-incomplete",
          message: "Unable to upload “photos”: 1 of 2 items landed",
          upload: {
            items: [{ name: "a.txt", path: "docs/a.txt", outcome: "created" }],
            failed: [{ name: "photos", reason: "disk-full", code: "ENOSPC" }],
            changeId: "upload-1",
          },
        },
      },
    });
  });

  test("maps a write in .nido or .git to 403 protected", () => {
    const error = new ProtectedContentPathError(".git", "code/app/.git/HEAD", {
      name: ".git",
      ownName: false,
    });
    expect(errorReply(error)).toEqual({
      status: 403,
      body: {
        error: {
          code: "protected",
          message: error.message,
          protectedPath: { folder: ".git", path: "code/app/.git/HEAD" },
        },
      },
    });
  });

  test("includes trash error details and the folder name from a failed page rename", () => {
    const refusal = { action: "delete", path: "docs", systemCode: "EBUSY", partial: true } as const;
    const trash = new TrashError("not-permitted", "Sentence.", null, refusal);
    expect(errorReply(trash).body.error).toEqual({
      code: "not-permitted",
      message: "Sentence.",
      refusal,
    });
    const rename = new PageRenameError("reserved-name", "Sentence.", "CON");
    expect(errorReply(rename).body.error.folderName).toBe("CON");
  });

  test("reports when Restore moved the existing item to trash before failing", () => {
    const error = new TrashError("failed", "Sentence.");
    error.replaced = "docs/notes";
    expect(errorReply(error).body.error).toEqual({
      code: "failed",
      message: "Sentence.",
      replaced: true,
    });
  });

  test("returns the reason and path for an upload refused before it starts", () => {
    const refusal = { reason: "protected", path: ".nido" } as const;
    const error = new UploadError("protected", "Sentence.", [], refusal);
    expect(errorReply(error).body.error.uploadRefusal).toEqual(refusal);
  });

  test("answers anything unknown with internal-error", () => {
    expect(errorReply(new Error("boom"))).toEqual({
      status: 500,
      body: { error: { code: "internal-error" } },
    });
  });
});
