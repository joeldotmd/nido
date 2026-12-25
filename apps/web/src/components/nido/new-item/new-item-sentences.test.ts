import { describe, expect, test } from "vitest";
import { ApiError } from "@/api/api-client";
import { createError, NEW_NAME_HAS_SLASH, newItemFromName } from "./new-item-sentences";

describe("newItemFromName", () => {
  test("a name ending in / is a folder, any other a file", () => {
    expect(newItemFromName("photos/")).toEqual({ kind: "folder", name: "photos" });
    expect(newItemFromName("notes.md")).toEqual({ kind: "file", name: "notes.md" });
    expect(newItemFromName("Makefile")).toEqual({ kind: "file", name: "Makefile" });
  });

  test("the kind chosen from New is used, unless the name ends in /", () => {
    expect(newItemFromName("drafts", "folder")).toEqual({ kind: "folder", name: "drafts" });
    expect(newItemFromName("drafts/", "folder")).toEqual({ kind: "folder", name: "drafts" });
    expect(newItemFromName("todo.txt", "file")).toEqual({ kind: "file", name: "todo.txt" });
    expect(newItemFromName("photos/", "file")).toEqual({ kind: "folder", name: "photos" });
  });

  test("nothing typed makes nothing", () => {
    expect(newItemFromName("")).toBeNull();
    expect(newItemFromName("  ")).toBeNull();
    expect(newItemFromName("/")).toBeNull();
  });

  test("a / before the end is refused", () => {
    expect(newItemFromName("a/b")).toEqual({ error: NEW_NAME_HAS_SLASH });
    expect(newItemFromName("a/b/")).toEqual({ error: NEW_NAME_HAS_SLASH });
  });
});

describe("createError", () => {
  const refusal = (status: number, code: string, message: string, more: object = {}) =>
    new ApiError("refused", status, { code, message, ...more }, message);
  const asked = { folder: "inbox", name: "receipts", nestName: "Personal" };

  test("a taken name says what has it, and in which folder", () => {
    const taken = (existing?: string, folder = "projects/trip-plan") =>
      createError(
        refusal(409, "name-taken", "Unable to create `receipts`: the name is taken", {
          existing,
        }),
        { ...asked, folder },
      );
    expect(taken("file")).toBe("A file with this name already exists in `trip-plan`.");
    expect(taken("folder")).toBe("A folder with this name already exists in `trip-plan`.");
    expect(taken("page")).toBe("A Page with this name already exists in `trip-plan`.");
    expect(taken("project")).toBe("A Project with this name already exists in `trip-plan`.");
    // An API that doesn't say, or says something this Web doesn't know.
    expect(taken()).toBe("An item with this name already exists in `trip-plan`.");
    expect(taken("toString")).toBe("An item with this name already exists in `trip-plan`.");
    // The Nest top, by the Nest's name in plain text.
    expect(taken("file", ".")).toBe("A file with this name already exists in Personal.");
  });

  test("a protected name, as typed", () => {
    expect(
      createError(refusal(403, "protected", "Unable to write in `.git`: `inbox/.Git`"), {
        ...asked,
        name: ".Git",
      }),
    ).toBe("`.Git` is a reserved name.");
  });

  test("a protected folder", () => {
    expect(
      createError(refusal(403, "protected", "Unable to write in `.nido`: `.nido/cache`"), {
        folder: ".nido/cache",
        name: "notes.md",
        nestName: "Personal",
      }),
    ).toBe("You can't create items inside `.nido`.");
  });

  test("other refusals give Core's reason alone, as a sentence", () => {
    expect(
      createError(
        refusal(500, "failed", "Unable to create `receipts`: the file system returned `ENOSPC`"),
        asked,
      ),
    ).toBe("The disk is full.");
    expect(
      createError(
        refusal(500, "failed", "Unable to create `receipts`: the file system returned `EDQUOT`"),
        asked,
      ),
    ).toBe("The disk is full.");
    expect(
      createError(
        refusal(
          403,
          "not-permitted",
          "Unable to create `receipts`: you don't have the necessary permissions",
        ),
        asked,
      ),
    ).toBe("You don't have permission.");
    expect(
      createError(refusal(400, "invalid-name", "Unable to create `a\\b`: not a valid name"), {
        ...asked,
        name: "a\\b",
      }),
    ).toBe("Enter a valid name.");
    expect(
      createError(
        refusal(400, "folder-not-found", "Unable to create: the folder `docs` doesn't exist"),
        { folder: "docs", name: "Untitled", nestName: "Personal" },
      ),
    ).toBe("The folder `docs` doesn't exist.");
    expect(
      createError(
        refusal(403, "not-permitted", "Unable to create in `a:b`: it is being used by another app"),
        { folder: "a:b", name: "notes.md", nestName: "Personal" },
      ),
    ).toBe("It is being used by another app.");
  });

  test("a lost connection says nothing", () => {
    expect(
      createError(new ApiError("unreachable", null, null, "offline"), {
        ...asked,
        folder: ".",
        name: "",
      }),
    ).toBeNull();
  });
});
