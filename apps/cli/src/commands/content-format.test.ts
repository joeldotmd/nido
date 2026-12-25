import { describe, expect, test } from "bun:test";
import type { ContentTreeNode, DiscoveryEntry, ItemSummary } from "@nido/core";
import {
  directoryTypeLabel,
  formatContentTree,
  formatContentTreeEntry,
  formatDiscoveryEntryDetails,
  formatDiscoveryEntryList,
  formatDuration,
  formatProjectList,
} from "./content-format.js";
import { getCliIcons } from "../ui/icons.js";
import { configureCliColor } from "../ui/style.js";

const CLI_ICONS = getCliIcons("unicode");

describe("content CLI formatting", () => {
  const directory: DiscoveryEntry = {
    kind: "container",
    path: "ordinary",
    name: "ordinary",
    parentPath: ".",
    system: false,
  };

  test("uses Folder on Windows and Directory on POSIX platforms", () => {
    expect(directoryTypeLabel("win32")).toBe("Folder");
    expect(directoryTypeLabel("linux")).toBe("Directory");
    expect(directoryTypeLabel("darwin")).toBe("Directory");
  });

  test("aligns list type columns while keeping icons and parenthesized types", () => {
    const entries: DiscoveryEntry[] = [
      {
        kind: "page",
        path: "project",
        name: "project",
        parentPath: ".",
        system: false,
        representation: "page-container",
        pagePath: "project/page.md",
      },
      directory,
      {
        kind: "page",
        path: "notes.md",
        name: "notes.md",
        parentPath: ".",
        system: false,
        representation: "standalone-markdown",
        pagePath: "notes.md",
      },
      {
        kind: "file",
        path: "report.pdf",
        name: "report.pdf",
        parentPath: ".",
        system: false,
      },
    ];

    expect(formatDiscoveryEntryList(entries, "linux", "unicode")).toEqual([
      `${CLI_ICONS.page}  project     (Page)`,
      `${CLI_ICONS.directory}  ordinary    (Directory)`,
      `${CLI_ICONS.page}  notes.md    (Page)`,
      `${CLI_ICONS.file}  report.pdf  (File)`,
    ]);
    expect(formatDiscoveryEntryList([directory], "win32", "unicode")).toEqual([
      `${CLI_ICONS.directory}  ordinary  (Folder)`,
    ]);
  });

  test("adds Git repo without changing the underlying Content kind", () => {
    const repo: DiscoveryEntry = {
      kind: "container",
      path: "nido",
      name: "nido",
      parentPath: ".",
      system: false,
      repository: { kind: "git" },
    };

    expect(formatDiscoveryEntryList([repo], "linux", "ascii")).toEqual([
      "[D]  nido  (Directory · Git repo)",
    ]);
  });

  test("marks ignored tree placeholders without changing their Content kind", () => {
    expect(
      formatContentTreeEntry(
        {
          kind: "container",
          path: "node_modules",
          name: "node_modules",
          parentPath: ".",
          system: false,
        },
        1,
        true,
        "linux",
        "ascii",
      ),
    ).toBe("  [D]  node_modules (Directory · Ignored)");
  });

  test("renders deterministic ASCII and icon-free list fallbacks", () => {
    const entries: DiscoveryEntry[] = [
      {
        kind: "page",
        path: "project",
        name: "project",
        parentPath: ".",
        system: false,
        representation: "page-container",
        pagePath: "project/page.md",
      },
      directory,
    ];

    expect(formatDiscoveryEntryList(entries, "linux", "ascii")).toEqual([
      "[P]  project   (Page)",
      "[D]  ordinary  (Directory)",
    ]);
    expect(formatDiscoveryEntryList(entries, "linux", "none")).toEqual([
      "project   (Page)",
      "ordinary  (Directory)",
    ]);
  });

  test("uses connector-style tree output with vertical guides for continuing siblings", () => {
    const tree: ContentTreeNode = {
      entry: {
        kind: "container",
        path: ".",
        name: "root",
        parentPath: null,
        system: false,
      },
      children: [
        {
          entry: {
            kind: "container",
            path: "project",
            name: "project",
            parentPath: ".",
            system: false,
          },
          children: [
            {
              entry: {
                kind: "file",
                path: "project/report.pdf",
                name: "report.pdf",
                parentPath: "project",
                system: false,
              },
              children: [],
            },
          ],
        },
        {
          entry: {
            kind: "page",
            path: "README.md",
            name: "README.md",
            parentPath: ".",
            system: false,
            representation: "standalone-markdown",
            pagePath: "README.md",
          },
          children: [],
        },
      ],
    };

    expect(formatContentTree(tree, 0, "linux", "unicode")).toEqual([
      `${CLI_ICONS.directory}  . (Current path) (Directory)`,
      `├── ${CLI_ICONS.directory}  project (Directory)`,
      `│   └── ${CLI_ICONS.file}  report.pdf (File)`,
      `└── ${CLI_ICONS.page}  README.md (Page)`,
    ]);
  });

  test("annotates literal dot paths as the current path in inspect details", () => {
    const root: DiscoveryEntry = {
      kind: "container",
      path: ".",
      name: "root",
      parentPath: null,
      system: false,
    };

    expect(formatDiscoveryEntryDetails(root, "linux", "none")).toContain("Path: . (Current path)");
  });

  test("uses icons in inspect type, location, page path, and system fields", () => {
    const entry: DiscoveryEntry = {
      kind: "page",
      path: ".nido/project",
      name: "project",
      parentPath: ".nido",
      system: true,
      representation: "page-container",
      pagePath: ".nido/project/page.md",
    };

    const output = formatDiscoveryEntryDetails(entry, "linux", "unicode");
    expect(output[0]).toBe(`${CLI_ICONS.page} project`);
    expect(output.some((line) => line.includes(`${CLI_ICONS.page} Page`))).toBe(true);
    expect(output.some((line) => line.includes(`${CLI_ICONS.directory} .nido`))).toBe(true);
    expect(output.some((line) => line.includes(`${CLI_ICONS.page} .nido/project/page.md`))).toBe(
      true,
    );
    expect(output.some((line) => line.includes(`${CLI_ICONS.system} Yes`))).toBe(true);
  });

  test("styles paths in inspect fields, and leaves a tree's top plain", () => {
    const cyan = (value: string) => `\u001B[36m${value}\u001B[39m`;
    const root: DiscoveryEntry = {
      kind: "container",
      path: ".",
      name: "root",
      parentPath: null,
      system: false,
    };
    const notes: DiscoveryEntry = {
      kind: "container",
      path: "resources/notes",
      name: "notes",
      parentPath: "resources",
      system: false,
    };
    configureCliColor("always");
    try {
      const details = formatDiscoveryEntryDetails(notes, "linux", "none");
      expect(details).toContain(`\u001B[2mPath:\u001B[22m   ${cyan("resources/notes")}`);
      expect(details).toContain(`\u001B[2mParent:\u001B[22m ${cyan("resources")}`);
      expect(formatContentTree({ entry: root, children: [] }, 0, "linux", "none")[0]).toStartWith(
        ". \u001B[2m(Current path)",
      );
    } finally {
      configureCliColor("never");
    }
  });
});

describe("Project list formatting", () => {
  const project = (path: string, title: string, gitIgnored = false): ItemSummary => ({
    kind: "page",
    name: path.split("/").at(-1)!,
    title,
    path,
    id: null,
    role: "project",
    size: null,
    modifiedAt: "2026-01-01T00:00:00.000Z",
    createdAt: null,
    mediaType: null,
    modes: [],
    preview: null,
    canContain: true,
    repository: null,
    hidden: { gitIgnored, revealedBy: null },
    issues: [],
  });

  test("says Ignored for a Git-ignored Project and dims it", () => {
    configureCliColor("always");
    try {
      const [row] = formatProjectList(
        { items: [project("build/demo", "Demo", true)], hidden: [] },
        "ascii",
      );
      expect(row).toStartWith("\u001B[2m");
      expect(row).toContain("(Project · Ignored)");
    } finally {
      configureCliColor("never");
    }
  });

  test("prints the hidden group only when asked, without a blank line before it alone", () => {
    configureCliColor("never");
    const projects = { items: [], hidden: [project(".archive/old", "Old")] };
    expect(formatProjectList(projects, "none")).toEqual([]);
    expect(formatProjectList(projects, "none", true)).toEqual([
      "Hidden projects (1)",
      "Old  .archive/old  (Project)",
    ]);
  });

  test("lines up titles and paths across both groups", () => {
    configureCliColor("never");
    const projects = {
      items: [project("projects/trip-plan", "Trip Plan")],
      hidden: [project(".archive/old", "Old")],
    };
    expect(formatProjectList(projects, "none", true)).toEqual([
      "Trip Plan  projects/trip-plan  (Project)",
      "",
      "Hidden projects (1)",
      "Old        .archive/old        (Project)",
    ]);
  });
});

describe("duration formatting", () => {
  test("shows minutes and seconds, and hours from an hour, rounded to the second", () => {
    expect(formatDuration(0.5)).toBe("0:01");
    expect(formatDuration(6.03)).toBe("0:06");
    expect(formatDuration(59.6)).toBe("1:00");
    expect(formatDuration(754)).toBe("12:34");
    expect(formatDuration(3_725)).toBe("1:02:05");
  });
});
