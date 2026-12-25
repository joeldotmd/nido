import { describe, expect, test } from "bun:test";
import type { NestCatalog } from "./catalog-items.js";
import type { CatalogEntry } from "./catalog-types.js";
import { isNidoPage, pageFolders } from "./page-folders.js";

const entry = (kind: CatalogEntry["kind"], path: string): CatalogEntry => ({
  kind,
  path,
  status: "present",
});

const catalog = (entries: CatalogEntry[]): NestCatalog => ({ entries, repositories: [] });

describe("the folders with a Nido Page", () => {
  test("a Page in folder form is a Nido Page; a Markdown file isn't", () => {
    expect(isNidoPage(entry("page", "areas/health"))).toBe(true);
    expect(isNidoPage(entry("page", "inbox/quick-note.md"))).toBe(false);
    expect(isNidoPage(entry("page", "inbox/LOUD.MD"))).toBe(false);
    expect(isNidoPage(entry("container", "areas"))).toBe(false);
    expect(isNidoPage(entry("file", "notes.txt"))).toBe(false);
    // The catalog keeps no form, so a Page folder named like a Markdown file is taken for one.
    expect(isNidoPage(entry("page", "drafts/notes.md"))).toBe(false);
  });

  test("holds each Nido Page and every folder above it, nested Pages and Projects too", () => {
    const set = pageFolders(
      catalog([
        entry("container", "projects"),
        // A Project is a Page in folder form; its role is in its head, which isn't read.
        entry("page", "projects/app"),
        entry("container", "projects/app/planning"),
        entry("page", "projects/app/planning/kanban.md"),
        entry("page", "projects/app/planning/roadmap"),
        entry("container", "areas"),
        entry("container", "areas/deep"),
        entry("container", "areas/deep/er"),
        entry("page", "areas/deep/er/health"),
        entry("page", "top"),
      ]),
    );
    expect([...set].sort()).toEqual([
      "areas",
      "areas/deep",
      "areas/deep/er",
      "areas/deep/er/health",
      "projects",
      "projects/app",
      "projects/app/planning",
      "projects/app/planning/roadmap",
      "top",
    ]);
  });

  test("leaves out folders with only Markdown files, other files or nothing in them", () => {
    const set = pageFolders(
      catalog([
        entry("container", "inbox"),
        entry("page", "inbox/quick-note.md"),
        entry("container", "code"),
        entry("file", "code/index.ts"),
        entry("reference", "code/health.nido-ref"),
        entry("symlink", "code/link"),
        entry("container", "empty"),
        entry("page", "readme.md"),
      ]),
    );
    expect(set.size).toBe(0);
  });

  test("ignores the hidden-file rules: a listing applies them", () => {
    const set = pageFolders(
      catalog([entry("container", ".archive"), entry("page", ".archive/old-project")]),
    );
    expect([...set].sort()).toEqual([".archive", ".archive/old-project"]);
  });
});
