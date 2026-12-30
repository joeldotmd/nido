import { describe, expect, test } from "bun:test";
import type { ItemSummary } from "@nido/core";
import { formatNameSearch, formatPageGroups } from "./item-format.js";
import { configureCliColor } from "../ui/style.js";

function item(path: string, overrides: Partial<ItemSummary> = {}): ItemSummary {
  return {
    kind: "page",
    name: path.split("/").at(-1)!,
    title: null,
    path,
    id: null,
    role: null,
    size: null,
    modifiedAt: "2026-01-01T00:00:00.000Z",
    createdAt: null,
    mediaType: null,
    modes: [],
    preview: null,
    canContain: true,
    repository: null,
    hidden: { gitIgnored: false, revealedBy: null },
    issues: [],
    ...overrides,
  };
}

describe("Pages formatting", () => {
  test("heads each group with its name and lines up titles and paths across groups", () => {
    configureCliColor("never");
    expect(
      formatPageGroups(
        [
          { groupPath: ".", groupName: "test", pages: [item("welcome.md")] },
          {
            groupPath: "projects",
            groupName: "projects",
            pages: [
              item("projects/alpha", { role: "project", title: "Alpha" }),
              item("projects/alpha/plan.md"),
            ],
          },
        ],
        "none",
      ),
    ).toEqual([
      "test",
      "welcome.md  welcome.md              (Page)",
      "",
      "projects",
      "Alpha       projects/alpha          (Project)",
      "plan.md     projects/alpha/plan.md  (Page)",
    ]);
    expect(formatPageGroups([], "none")).toEqual(["No pages yet."]);
  });

  test("styles folder headings as paths and leaves the rows plain when color is on", () => {
    configureCliColor("always");
    try {
      const lines = formatPageGroups(
        [
          { groupPath: ".", groupName: "test", pages: [item("welcome.md")] },
          { groupPath: "code/app", groupName: "code/app", pages: [item("code/app/README.md")] },
        ],
        "none",
      );
      expect(lines[0]).toBe("\u001B[1mtest\u001B[22m");
      expect(lines[3]).toBe("\u001B[36mcode/app\u001B[39m");
      expect(lines[4]).toStartWith("README.md   code/app/README.md");
    } finally {
      configureCliColor("never");
    }
  });
});

describe("Name search formatting", () => {
  test("names each kind, says Ignored and Git repo, and dims what the peek reveals", () => {
    configureCliColor("always");
    try {
      const lines = formatNameSearch(
        {
          items: [
            item("code/app", { kind: "container", repository: { kind: "git" } }),
            item("build/app.log", {
              kind: "file",
              hidden: { gitIgnored: true, revealedBy: "git-ignore" },
            }),
            item(".app", { kind: "symlink", hidden: { gitIgnored: false, revealedBy: "dotfile" } }),
          ],
          truncated: false,
        },
        "none",
        "linux",
      );
      expect(lines[0]).toContain("(Directory · Git repo)");
      expect(lines[0]).not.toStartWith("\u001B[2m");
      expect(lines[1]).toContain("(File · Ignored)");
      expect(lines[1]).toStartWith("\u001B[2m");
      expect(lines[2]).toContain("(Symlink)");
      expect(lines[2]).toStartWith("\u001B[2m");
    } finally {
      configureCliColor("never");
    }
  });

  test("says when there are no matches, or more than it shows", () => {
    configureCliColor("never");
    expect(formatNameSearch({ items: [], truncated: false }, "none")).toEqual(["No matches."]);
    const shown = { items: [item("a.md"), item("b.md")], truncated: true };
    expect(formatNameSearch(shown, "none")).toEqual([
      "a.md  a.md  (Page)",
      "b.md  b.md  (Page)",
      "",
      "Showing the first 2 matches",
    ]);
  });
});

test("reports unreadable folders and search limits even when nothing matches", () => {
  configureCliColor("never");
  const nothing = { items: [], truncated: false };
  const stopped =
    "Search stopped after checking 100,000 files and folders. Some matches may be missing.";
  expect(formatNameSearch({ ...nothing, unreadable: 0, stopped: false })).toEqual(["No matches."]);
  expect(formatNameSearch({ ...nothing, unreadable: 3, stopped: true })).toEqual([
    "No matches.",
    "",
    "3 folders couldn't be read.",
    stopped,
  ]);
  expect(
    formatNameSearch({ items: [item("a.md")], truncated: true, unreadable: 1 }, "none").slice(1),
  ).toEqual(["", "Showing the first 1 matches", "1 folder couldn't be read."]);
});
