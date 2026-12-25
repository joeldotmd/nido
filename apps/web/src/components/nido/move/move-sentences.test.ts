import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import {
  changedAfterPreview,
  conflictError,
  failedError,
  joinErrors,
  moved,
  nameHasSlash,
  previewGone,
  renamed,
  requestError,
} from "./move-sentences";

const paths = { from: "resources/notes.txt", to: "resources/meeting-notes.txt" };
const sentence = (code: string, rename: boolean, path = paths.from, folder = false) =>
  conflictError({ code, message: "Core's message.", path }, { ...paths, rename, folder }).message;

describe("conflictError", () => {
  it("says rename for every conflict in a rename", () => {
    expect(sentence("target-exists", true)).toBe(
      "Unable to rename: another file with this name (meeting-notes.txt) already exists in this folder.",
    );
    expect(sentence("source-protected", true)).toBe(
      "Unable to rename: Items in `.nido` or `.git` can't be renamed.",
    );
    expect(sentence("source-not-found", true)).toBe(
      "Unable to rename: `notes.txt` was moved or deleted.",
    );
    expect(sentence("target-exists", true, paths.from, true)).toBe(
      "Unable to rename: another folder with this name (meeting-notes.txt) already exists in this folder.",
    );
    for (const code of [
      "target-parent-missing",
      "source-target-overlap",
      "stale-links",
      "source-symlink",
    ]) {
      expect(sentence(code, true)).toMatch(/^Unable to rename[: ]/);
    }
  });

  it("names the `.nido` or `.git` a rename or move would write to", () => {
    const named = (name: string, ownName: boolean, rename: boolean, folder = false) =>
      conflictError(
        {
          code: "target-protected",
          message: "Core's message.",
          path: paths.to,
          protectedName: { name, ownName },
        },
        { ...paths, rename, folder },
      ).message;
    expect(named(".git", true, true)).toBe("Unable to rename: A file can't be named `.git`.");
    expect(named(".Nido", true, true, true)).toBe(
      "Unable to rename: A folder can't be named `.Nido`.",
    );
    expect(named(".nido", false, false)).toBe("Unable to move: Items can't be moved into `.nido`.");
    expect(named(".git", true, false)).toBe("Unable to move: A file can't be named `.git`.");
    // A Page, as a folder or as a Markdown file, is named as a Page.
    expect(
      conflictError(
        {
          code: "target-protected",
          message: "Core's message.",
          path: paths.to,
          protectedName: { name: ".git", ownName: true },
        },
        { ...paths, rename: true, folder: false, page: true },
      ).message,
    ).toBe("Unable to rename: A Page can't be named `.git`.");
    // Core couldn't name it: the general sentence, as for an item already inside.
    expect(sentence("target-protected", true)).toBe(
      "Unable to rename: Items in `.nido` or `.git` can't be renamed.",
    );
  });

  it("says move for a move", () => {
    expect(sentence("target-exists", false)).toBe(
      "Unable to move: another file with this name (meeting-notes.txt) already exists in this folder.",
    );
    expect(sentence("source-target-overlap", false)).toBe(
      "Unable to move: a folder can't go inside itself.",
    );
    expect(sentence("source-protected", false)).toBe(
      "Unable to move: Items in `.nido` or `.git` can't be moved.",
    );
  });
});

describe("a request or run that failed", () => {
  const running = new ApiError(
    "conflict",
    409,
    { code: "move-running", message: "Unable to move: another move is running in this Nest." },
    "The Nido API answered HTTP 409.",
  );
  const gone = new ApiError("not-found", 404, { code: "move-not-found", message: "Gone." }, "");

  it("says rename in a rename", () => {
    expect(previewGone(true).message).toBe(
      "Unable to rename: it took too long to start. Try again.",
    );
    expect(requestError(gone, paths.from, true)?.message).toBe(
      "Unable to rename: it took too long to start. Try again.",
    );
    expect(requestError(running, paths.from, true)?.message).toBe(
      "Unable to rename: another move is running in this Nest.",
    );
    expect(requestError(new Error("Disk full."), paths.from, true)?.message).toBe(
      "Unable to rename `resources/notes.txt`: Disk full.",
    );
    expect(failedError(paths.from, { code: "EACCES" }, true).message).toBe(
      "Unable to rename `resources/notes.txt`: EACCES.",
    );
  });

  it("says move for a move", () => {
    expect(requestError(gone, paths.from, false)?.message).toBe(
      "Unable to move: it took too long to start. Try again.",
    );
    expect(requestError(running, paths.from, false)?.message).toBe(
      "Unable to move: another move is running in this Nest.",
    );
  });
});

describe("a preview that's out of date", () => {
  it("names each file Core says changed", () => {
    expect(sentence("stale-links", true, "resources/weekly-plan.md")).toBe(
      "Unable to rename: `resources/weekly-plan.md` changed just now. Try again.",
    );
    expect(sentence("stale-source", false)).toBe(
      "Unable to move: `resources/notes.txt` changed just now. Try again.",
    );
  });

  it("says something changed when Core names no file", () => {
    expect(sentence("stale-source", true, "resources/samples", true)).toBe(
      "Unable to rename: something changed just now. Try again.",
    );
    expect(sentence("stale-target", true, paths.to)).toBe(
      "Unable to rename: something changed just now. Try again.",
    );
  });

  it("joins them a sentence per line", () => {
    const joined = joinErrors([
      changedAfterPreview(true, "a.md"),
      changedAfterPreview(true, "b.md"),
      changedAfterPreview(true, "a.md"),
    ]);
    expect(joined).toEqual({
      message:
        "Unable to rename: `a.md` changed just now. Try again.\nUnable to rename: `b.md` changed just now. Try again.",
    });
    expect(joinErrors([])).toBeNull();
  });
});

describe("the toast and the Name field", () => {
  it("says what moved to where, from the Nest's top", () => {
    expect(moved("resources/notes.txt", "archive/notes.txt")).toBe(
      "Moved `resources/notes.txt` to `archive/notes.txt`",
    );
    expect(renamed("resources/notes.txt", "resources/meeting-notes.txt")).toBe(
      "Renamed `notes.txt` to `meeting-notes.txt`",
    );
  });

  it("says a name can't have a slash, with Rename's or Move's verb", () => {
    expect(nameHasSlash(true)).toBe("Unable to rename: a name can't have `/` in it.");
    expect(nameHasSlash(false)).toBe("Unable to move: a name can't have `/` in it.");
  });
});
