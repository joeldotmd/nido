import { describe, expect, test } from "bun:test";
import type { ContentTreeEvent } from "@nido/core";
import { getCliIcons } from "../ui/icons.js";
import { runContentTreeCommand } from "./content-tree.js";

const CLI_ICONS = getCliIcons("unicode");

describe("content tree CLI", () => {
  test("renders normalized hierarchy from Core", async () => {
    const output: string[] = [];
    const events: ContentTreeEvent[] = [
      {
        kind: "entry",
        depth: 0,
        ignored: false,
        revealedBy: null,
        isLastSibling: true,
        ancestorHasNextSibling: [],
        entry: {
          kind: "container",
          path: ".",
          name: "root",
          parentPath: null,
          system: false,
        },
      },
      {
        kind: "entry",
        depth: 1,
        ignored: false,
        revealedBy: null,
        isLastSibling: false,
        ancestorHasNextSibling: [],
        entry: {
          kind: "container",
          path: "project",
          name: "project",
          parentPath: ".",
          system: false,
        },
      },
      {
        kind: "entry",
        depth: 2,
        ignored: false,
        revealedBy: null,
        isLastSibling: true,
        ancestorHasNextSibling: [true],
        entry: {
          kind: "file",
          path: "project/report.pdf",
          name: "report.pdf",
          parentPath: "project",
          system: false,
        },
      },
      {
        kind: "entry",
        depth: 1,
        ignored: false,
        revealedBy: null,
        isLastSibling: true,
        ancestorHasNextSibling: [],
        entry: {
          kind: "page",
          path: "README.md",
          name: "README.md",
          parentPath: ".",
          system: false,
          representation: "standalone-markdown",
          pagePath: "README.md",
        },
      },
      {
        kind: "summary",
        summary: {
          emittedEntries: 4,
          hiddenIgnoredEntries: 2,
          shownIgnoredEntries: 0,
          hiddenRepositoryInternals: 1,
          prunedRepositories: 1,
          truncatedByDepth: false,
          truncatedByEntries: false,
          maxDepth: 6,
          maxEntries: 1000,
        },
      },
    ];

    const success = await runContentTreeCommand(".", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      streamTree: async function* () {
        for (const event of events) yield event;
      },
    });

    expect(success).toBe(true);
    expect(output).toEqual([
      `${CLI_ICONS.directory}  . (Current path) (Directory)`,
      `├── ${CLI_ICONS.directory}  project (Directory)`,
      `│   └── ${CLI_ICONS.file}  report.pdf (File)`,
      `└── ${CLI_ICONS.page}  README.md (Page)`,
      "2 ignored entries hidden by Git rules.",
      "1 repository-internal entry hidden. Use --internal to include it.",
      "1 Git repository shown as a root only. Target a repo directly to expand it.",
    ]);
  });
});
