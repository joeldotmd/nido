import type { ItemSummary } from "@nido/core/content-contract";
import { describe, expect, test } from "vitest";
import { markRead, readingOf } from "@/api/readings";
import type { WorkspaceTab } from "../workspace-context";
import { newItemFolder as folderFor } from "./new-item-folder";

type Tab = Pick<WorkspaceTab, "kind" | "path" | "canContain">;
/** The folder's path alone, for a tab keyed by its path whose item isn't read yet. */
const newItemFolder = (tab: Tab | undefined) =>
  folderFor(tab && { ...tab, key: tab.path ?? "/projects" }, null).path;

describe("newItemFolder", () => {
  test("a shown folder, Project or Page in folder form takes new items itself", () => {
    expect(newItemFolder({ kind: "container", path: "docs/photos", canContain: true })).toBe(
      "docs/photos",
    );
    expect(newItemFolder({ kind: "project", path: "projects/shop", canContain: true })).toBe(
      "projects/shop",
    );
    expect(newItemFolder({ kind: "page", path: "docs/trip-plan", canContain: true })).toBe(
      "docs/trip-plan",
    );
    expect(newItemFolder({ kind: "repository", path: "code/app", canContain: true })).toBe(
      "code/app",
    );
    expect(newItemFolder({ kind: "container", path: ".", canContain: true })).toBe(".");
  });

  test("a shown file or plain Markdown file puts them beside it, in its folder", () => {
    expect(newItemFolder({ kind: "file", path: "docs/notes.txt", canContain: false })).toBe("docs");
    expect(newItemFolder({ kind: "page", path: "docs/notes.md", canContain: false })).toBe("docs");
    expect(newItemFolder({ kind: "page", path: "notes.md", canContain: false })).toBe(".");
  });

  test("a folder or Page in the trash or gone puts them in the folder it was in", () => {
    expect(newItemFolder({ kind: "page", path: "docs/trip-plan", canContain: false })).toBe("docs");
    expect(newItemFolder({ kind: "container", path: "docs/photos", canContain: false })).toBe(
      "docs",
    );
  });

  test("a tab saved before it said whether it holds items goes by its kind", () => {
    expect(newItemFolder({ kind: "container", path: "docs/photos" })).toBe("docs/photos");
    expect(newItemFolder({ kind: "project", path: "projects/shop" })).toBe("projects/shop");
    expect(newItemFolder({ kind: "page", path: "docs/Roadmap" })).toBe("docs");
  });

  test("nothing shown, or a view, is the Nest's top", () => {
    expect(newItemFolder(undefined)).toBe(".");
    expect(newItemFolder({ kind: "page", path: null })).toBe(".");
    expect(newItemFolder({ kind: "project", path: null })).toBe(".");
  });

  test("uses the path and reading from the tab's item even when the tab shows an older path", () => {
    const seen = "s.3";
    const item = markRead({ id: "id-1", path: "docs/renamed" } as ItemSummary, seen);
    const tab = { key: "id-1", kind: "page" as const, path: "docs/trip-plan", canContain: true };
    expect(folderFor(tab, item)).toEqual({ path: "docs/renamed", seen, id: "id-1" });
    expect(folderFor({ ...tab, canContain: false }, item)).toEqual({
      path: "docs",
      seen,
      id: null,
    });
    expect(readingOf(item)).toBe(seen);
  });

  test("leaves the folder without a reading when the tab's item is missing or the IDs differ", () => {
    const other = markRead({ id: "id-2", path: "elsewhere" } as ItemSummary, "s.3");
    const tab = { key: "id-1", kind: "page" as const, path: "docs/trip-plan", canContain: true };
    expect(folderFor(tab, other)).toEqual({ path: "docs/trip-plan", seen: null, id: null });
    expect(folderFor(tab, null)).toEqual({ path: "docs/trip-plan", seen: null, id: null });
  });
});
