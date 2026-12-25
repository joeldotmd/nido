import { describe, expect, test } from "bun:test";
import type { DiscoveryEntry } from "@nido/core";
import { getCliIcons } from "../ui/icons.js";
import { runContentListCommand } from "./content-list.js";

const CLI_ICONS = getCliIcons("unicode");

describe("content list CLI", () => {
  test("renders immediate normalized discovery entries from Core", async () => {
    const output: string[] = [];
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
      {
        entryKind: "symlink",
        path: "shortcut",
        name: "shortcut",
        parentPath: ".",
        system: false,
      },
    ];

    const success = await runContentListCommand(".", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      list: async () => ({
        entries: entries.map((entry) => ({
          entry,
          hidden: { gitIgnored: false, revealedBy: null },
        })),
        hiddenCount: 0,
      }),
    });

    expect(success).toBe(true);
    expect(output).toEqual([
      `${CLI_ICONS.page}  project   (Page)`,
      `${CLI_ICONS.symlink}  shortcut  (Symlink)`,
    ]);
  });
});
