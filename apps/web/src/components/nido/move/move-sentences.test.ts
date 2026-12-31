import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import {
  conflictError,
  copied,
  failedError,
  joinErrors,
  moved,
  NAME_HAS_SLASH,
  previewGone,
  previewError,
  renamed,
  requestError,
  type RunAction,
} from "./move-sentences";

const paths = {
  from: "resources/notes.txt",
  to: "resources/meeting-notes.txt",
  nestName: "Personal",
};
const sentence = (code: string, action: RunAction, path = paths.from) =>
  conflictError(
    { code, message: "Unable to move `a:b`: the disk is full.", path },
    { ...paths, action },
  ).message;

describe("conflictError", () => {
  it("uses the same words for a taken name before and after review", () => {
    expect(sentence("target-exists", "rename")).toBe(
      "An item named “meeting-notes.txt” already exists in `resources`. Choose a different name.",
    );
    expect(sentence("target-exists", "move")).toBe(
      "An item named “meeting-notes.txt” already exists in `resources`.",
    );
    expect(sentence("source-not-found", "rename")).toBe("“notes.txt” couldn't be found here.");
    expect(sentence("target-parent-missing", "move")).toBe(
      "The destination folder `resources` couldn't be found.",
    );
  });
  it("names the reserved name or the protected folder", () => {
    const named = (name: string, ownName: boolean, action: RunAction) =>
      conflictError(
        { code: "target-protected", message: "", path: paths.to, protectedName: { name, ownName } },
        { ...paths, action },
      ).message;
    expect(named(".git", true, "rename")).toBe("“.git” is a reserved name.");
    expect(named(".Nido", true, "move")).toBe("“.Nido” is a reserved name.");
    expect(named(".git", false, "move")).toBe("You can't move items into “.git”.");
    expect(sentence("source-protected", "rename")).toBe(
      "Items in “.nido” or “.git” can't be renamed.",
    );
    expect(sentence("source-protected", "move")).toBe("Items in “.nido” or “.git” can't be moved.");
  });
  it("distinguishes moving a folder into itself from replacing its parent", () => {
    const conflict = {
      code: "source-target-overlap",
      path: "docs/a",
      message: "Transfer source cannot be the item it replaces, or inside it",
    };
    expect(
      conflictError(conflict, { from: "docs", to: "docs/a", action: "move", nestName: "Personal" })
        .message,
    ).toBe("A folder can't be moved into itself.");
    expect(
      conflictError(conflict, { from: "docs/a", to: "docs", action: "move", nestName: "Personal" })
        .message,
    ).toBe(conflict.message + ".");
  });
  it("shows only Core's reason for other conflicts", () => {
    expect(sentence("source-symlink", "move")).toBe("The disk is full.");
    expect(sentence("target-protected", "rename")).toBe("The disk is full.");
  });
});

describe("a request or run that failed", () => {
  const running = new ApiError(
    "conflict",
    409,
    { code: "move-running", message: "Unable to move: another move is running in this Nest." },
    "Request refused.",
  );
  const gone = new ApiError("not-found", 404, { code: "move-not-found", message: "Gone." }, "");

  it("says rename in a rename", () => {
    expect(previewGone("rename").message).toBe("The rename took too long to start. Try again.");
    expect(requestError(gone, "rename")?.message).toBe(
      "The rename took too long to start. Try again.",
    );
    expect(requestError(running, "rename")?.message).toBe("Another move is running in this Nest.");
    expect(requestError(new Error("Disk full."), "rename")?.message).toBe("Disk full.");
    expect(failedError({ code: "EACCES" }, "rename").message).toBe("The item couldn't be renamed.");
    expect(failedError({ code: "internal-error" }, "move").message).toBe(
      "The move couldn't be completed.",
    );
  });

  it("suggests retrying the rename when paths change and keeps the original message for moves", () => {
    const changed = {
      code: "move-paths-changed",
      message: "The item or its destination may have changed. Start the move again.",
    };
    const refused = new ApiError("conflict", 409, changed, "");
    const again = "The item or its location may have changed. Try renaming it again.";
    expect(failedError(changed, "rename").message).toBe(again);
    expect(requestError(refused, "rename")?.message).toBe(again);
    expect(requestError(refused, "move")?.message).toBe(changed.message);
  });

  it("distinguishes a missing original item from a failed lookup by ID", () => {
    const gone = (status: number, message: string) =>
      requestError(new ApiError("conflict", status, { code: "item-gone", message }, ""), "rename");
    expect(gone(409, "The original item is no longer here. Refresh the list.")?.message).toBe(
      "The original item is no longer here. Refresh the list.",
    );
    expect(gone(404, "This item couldn't be found.")?.message).toBe("This item couldn't be found.");
  });

  it("says move for a move", () => {
    expect(requestError(gone, "move")?.message).toBe("The move took too long to start. Try again.");
    expect(requestError(running, "move")?.message).toBe("Another move is running in this Nest.");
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
      previewError(
        preview(link(from, "links-changed"), source("source-changed")),
        "move",
        "Personal",
      )?.message,
    ).toBe("“trip” has changed on disk. Try again.");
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
    expect(previewError(answer, "rename", "Personal")?.message).toBe(
      "“trip” couldn't be found here.\n`docs/trips/a.md` couldn't be found. Try again.",
    );
  });
  it("keeps link errors when the source has no error", () => {
    expect(previewError(preview(link("docs/trip/a.md")), "move", "Personal")?.message).toContain(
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
    expect(previewError(answer, "rename", "Personal")?.message).toBe(
      "You don't have permission to change `docs`.",
    );
  });
});

describe("an interrupted move or rename", () => {
  const stopped = (to: string, recovery: "rolled-back" | "required") =>
    previewError(
      { id: "a", from: "docs/a", to, state: "interrupted", recovery, message: "The disk is full." },
      "move",
      "Personal",
    )?.message;
  it("says it was undone, or that it didn't finish", () => {
    expect(stopped("work/a", "rolled-back")).toBe("The disk is full. The move was undone.");
    expect(stopped("docs/b", "rolled-back")).toBe("The disk is full. The rename was undone.");
    expect(stopped("work/a", "required")).toBe("The move from `docs/a` to `work/a` didn't finish.");
    expect(stopped("docs/b", "required")).toBe(
      "The rename from `docs/a` to `docs/b` didn't finish.",
    );
  });
});

describe("a preview that's out of date", () => {
  const error = (
    reason: string,
    action: RunAction = "move",
    from = "docs/photos",
    to = "archive/photos",
  ) =>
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
      { from, to, action, nestName: "Personal" },
    );
  it.each(["target-parent-missing", "target-nest"] as const)(
    "names the Nest when %s is about its top folder",
    (reason) => {
      expect(
        conflictError(
          { code: "stale-target", message: "The plan is incomplete.", path: "photos", reason },
          { from: "docs/photos", to: "photos", action: "move", nestName: "Personal" },
        ).message,
      ).toBe("The Nest's top folder couldn't be verified. Try again.");
    },
  );
  it.each([
    ["source-changed", "“photos” has changed on disk. Try again."],
    ["source-missing", "“photos” couldn't be found here."],
    ["source-unreadable", "“photos” couldn’t be read."],
    ["source-read-only", "You don't have permission to change `docs`."],
    ["target-parent-missing", "The destination folder `archive` couldn't be found."],
    ["target-read-only", "You don't have permission to change `archive`."],
    ["target-nest", "`archive` isn't in this Nest."],
    ["links-changed", "`trip.md` has changed on disk. Try again."],
    ["links-missing", "`trip.md` couldn't be found. Try again."],
    ["plan-incomplete", "The plan is incomplete."],
    ["approval-mismatch", "The plan is incomplete."],
  ])("explains %s for moves and renames", (reason, detail) => {
    for (const action of ["rename", "move"] as const)
      expect(error(reason, action).message).toBe(detail);
  });
  it("names the destination and distinguishes moves from renames", () => {
    expect(error("target-taken").message).toBe(
      "An item named “photos” already exists in `archive`.",
    );
    expect(error("target-taken", "rename", "draft.md", "plan.md").message).toBe(
      "An item named “plan.md” already exists in Personal. Choose a different name.",
    );
    for (const reason of ["source-read-only", "target-read-only"])
      expect(error(reason, "rename", "draft.md", "plan.md").message).toBe(
        "You don't have permission to change this Nest.",
      );
  });
  it("keeps the path an older server names", () => {
    for (const code of ["stale-target", "stale-source", "stale-links"])
      expect(sentence(code, "rename", "docs/a.md")).toBe(
        "`docs/a.md` has changed on disk. Try again.",
      );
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
      "Renamed “notes.txt” to “meeting-notes.txt”",
    );
  });

  it("explains why the name is invalid", () => {
    expect(NAME_HAS_SLASH).toBe("A name can't contain `/`.");
  });
});

describe("a copy", () => {
  const at = { from: "docs", to: "docs/a", action: "copy", nestName: "Personal" } as const;
  it("uses copy wording for conflicts, errors, and the success message", () => {
    const overlap = { code: "source-target-overlap", path: "docs", message: "" };
    expect(conflictError(overlap, at).message).toBe("A folder can't be copied into itself.");
    const reserved = { code: "target-protected", path: "docs/a", message: "" };
    const protectedName = { name: ".git", ownName: false };
    expect(conflictError({ ...reserved, protectedName }, at).message).toBe(
      "You can't copy items into “.git”.",
    );
    expect(sentence("source-protected", "copy")).toBe(
      "Items in “.nido” or “.git” can't be copied.",
    );
    expect(previewGone("copy").message).toBe("The copy took too long to start. Try again.");
    expect(failedError({ code: "internal-error" }, "copy").message).toBe(
      "The copy couldn't be completed.",
    );
    expect(copied("docs/a.md", "docs/a (2).md")).toBe("Copied `docs/a.md` to `docs/a (2).md`");
  });
  it("distinguishes a failed copy in the same folder from a rename", () => {
    const stopped = { id: "a", from: "docs/a", to: "docs/a (2)", message: "The disk is full." };
    const error = (recovery: "rolled-back" | "required") =>
      previewError({ ...stopped, state: "interrupted", recovery }, "copy", "Personal")?.message;
    expect(error("rolled-back")).toBe("The disk is full.\nThe copy was undone.");
    expect(error("required")).toBe("The copy from `docs/a` to `docs/a (2)` didn't finish.");
  });
});
