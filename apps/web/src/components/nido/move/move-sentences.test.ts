import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import {
  conflictError,
  failedError,
  joinErrors,
  moved,
  NAME_HAS_SLASH,
  previewGone,
  previewError,
  renamed,
  requestError,
} from "./move-sentences";

const paths = { from: "resources/notes.txt", to: "resources/meeting-notes.txt" };
const sentence = (code: string, rename: boolean, path = paths.from) =>
  conflictError(
    { code, message: "Unable to move `a:b`: the disk is full.", path },
    { ...paths, rename },
  ).message;

describe("conflictError", () => {
  it("uses the same words for a taken name before and after review", () => {
    expect(sentence("target-exists", true)).toBe(
      "A file or folder named `meeting-notes.txt` already exists at this location. Choose a different name.",
    );
    expect(sentence("target-exists", false)).toBe(
      "A file or folder named `meeting-notes.txt` already exists in the destination folder.",
    );
    expect(sentence("source-not-found", true)).toBe("`notes.txt` was moved or deleted.");
    expect(sentence("target-parent-missing", false)).toBe("The folder `resources` doesn't exist.");
  });
  it("names the reserved name or the protected folder", () => {
    const named = (name: string, ownName: boolean, rename: boolean) =>
      conflictError(
        { code: "target-protected", message: "", path: paths.to, protectedName: { name, ownName } },
        { ...paths, rename },
      ).message;
    expect(named(".git", true, true)).toBe("`.git` is a reserved name.");
    expect(named(".Nido", true, false)).toBe("`.Nido` is a reserved name.");
    expect(named(".git", false, false)).toBe("Items can't be moved into `.git`.");
    expect(sentence("source-protected", true)).toBe("Items in `.nido` or `.git` can't be renamed.");
    expect(sentence("source-protected", false)).toBe("Items in `.nido` or `.git` can't be moved.");
  });
  it("distinguishes moving a folder into itself from replacing its parent", () => {
    const conflict = {
      code: "source-target-overlap",
      path: "docs/a",
      message: "Transfer source cannot be the item it replaces, or inside it",
    };
    expect(conflictError(conflict, { from: "docs", to: "docs/a", rename: false }).message).toBe(
      "A folder can't be moved into itself.",
    );
    expect(conflictError(conflict, { from: "docs/a", to: "docs", rename: false }).message).toBe(
      conflict.message + ".",
    );
  });
  it("shows only Core's reason for other conflicts", () => {
    expect(sentence("source-symlink", false)).toBe("The disk is full.");
    expect(sentence("target-protected", true)).toBe("The disk is full.");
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
    expect(previewGone(true).message).toBe("The rename took too long to start. Try again.");
    expect(requestError(gone, true)?.message).toBe("The rename took too long to start. Try again.");
    expect(requestError(running, true)?.message).toBe("Another move is running in this Nest.");
    expect(requestError(new Error("Disk full."), true)?.message).toBe("Disk full.");
    expect(failedError({ code: "EACCES" }).message).toBe("EACCES.");
  });

  it("says move for a move", () => {
    expect(requestError(gone, false)?.message).toBe("The move took too long to start. Try again.");
    expect(requestError(running, false)?.message).toBe("Another move is running in this Nest.");
  });
});

describe("one message per cause", () => {
  const from = "docs/trip";
  const source = (reason: string) => ({ code: "stale-source", reason, path: from, message: "" });
  const link = (path: string, reason = "links-missing") => ({
    code: "stale-links",
    reason,
    path,
    message: "",
  });
  const preview = (...conflicts: ReturnType<typeof source>[]) => ({
    id: "move",
    from,
    to: "archive/trip",
    state: "blocked" as const,
    conflicts,
  });
  it("reports one edit even if the moved file has links to update", () => {
    expect(
      previewError(preview(link(from, "links-changed"), source("source-changed")), false)?.message,
    ).toBe("`trip` has changed on disk. Try again.");
  });
  it("reports a missing source once and keeps unrelated link failures", () => {
    const answer = preview(
      source("source-missing"),
      source("source-read-only"),
      link(from),
      link("docs/trip/a.md"),
      link("docs/trip/b.md"),
      link("docs/trips/a.md"),
    );
    expect(previewError(answer, true)?.message).toBe(
      "`trip` was moved or deleted.\n`docs/trips/a.md` was moved or deleted. Try again.",
    );
  });
  it("keeps link errors when the source has no error", () => {
    expect(previewError(preview(link("docs/trip/a.md")), false)?.message).toContain(
      "`docs/trip/a.md`",
    );
  });
  it("shows a single permission error for a rename in a read-only folder", () => {
    const answer = {
      ...preview(source("source-read-only"), {
        ...source("target-read-only"),
        code: "stale-target",
      }),
      to: "docs/new",
    };
    expect(previewError(answer, true)?.message).toBe("You don't have permission to change `docs`.");
  });
});

describe("a preview that's out of date", () => {
  const error = (reason: string, rename = false, from = "docs/photos", to = "archive/photos") =>
    conflictError(
      {
        code: reason.startsWith("target")
          ? "stale-target"
          : reason.startsWith("links")
            ? "stale-links"
            : "stale-source",
        reason,
        path: "trip.md",
        message: "Unable to move: the plan is incomplete.",
      },
      { from, to, rename },
    );
  it.each(["target-parent-missing", "target-nest"] as const)(
    "names the Nest when %s is about its top folder",
    (reason) => {
      expect(
        conflictError(
          { code: "stale-target", message: "The plan is incomplete.", path: "photos", reason },
          { from: "docs/photos", to: "photos", rename: false },
        ).message,
      ).toBe("This Nest has changed on disk. Try again.");
    },
  );
  it.each([
    ["source-changed", "`photos` has changed on disk. Try again."],
    ["source-missing", "`photos` was moved or deleted."],
    ["source-unreadable", "`photos` couldn't be read."],
    ["source-read-only", "You don't have permission to change `docs`."],
    ["target-parent-missing", "The folder `archive` doesn't exist."],
    ["target-read-only", "You don't have permission to change `archive`."],
    ["target-nest", "`archive` isn't in this Nest."],
    ["links-changed", "`trip.md` has changed on disk. Try again."],
    ["links-missing", "`trip.md` was moved or deleted. Try again."],
    ["plan-incomplete", "The plan is incomplete."],
    ["approval-mismatch", "The plan is incomplete."],
  ])("explains %s for moves and renames", (reason, detail) => {
    for (const rename of [true, false]) expect(error(reason, rename).message).toBe(detail);
  });
  it("names the destination and distinguishes moves from renames", () => {
    expect(error("target-taken").message).toBe(
      "A file or folder named `photos` already exists in the destination folder.",
    );
    expect(error("target-taken", true, "draft.md", "plan.md").message).toBe(
      "A file or folder named `plan.md` already exists at this location. Choose a different name.",
    );
    for (const reason of ["source-read-only", "target-read-only"])
      expect(error(reason, true, "draft.md", "plan.md").message).toBe(
        "You don't have permission to change this Nest.",
      );
  });
  it("keeps the path an older server names", () => {
    for (const code of ["stale-target", "stale-source", "stale-links"])
      expect(sentence(code, true, "docs/a.md")).toBe("`docs/a.md` has changed on disk. Try again.");
  });
  it("shows each reason once", () => {
    const a = error("links-changed"),
      b = error("target-taken");
    expect(joinErrors([a, b, a])).toEqual({ message: a.message + "\n" + b.message });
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

  it("explains why the name is invalid", () => {
    expect(NAME_HAS_SLASH).toBe("A name can't contain `/`.");
  });
});
