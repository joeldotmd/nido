import { describe, expect, test } from "bun:test";
import { join, parse } from "node:path";
import type { FilesystemCreationResult } from "@nido/core";
import { getCliIcons } from "../ui/icons.js";
import { runCreateFilesystemCommand } from "./content-filesystem.js";

const ICONS = getCliIcons("unicode");

describe("filesystem creation CLI", () => {
  test("renders container, file, and Markdown creation using existing content vocabulary", async () => {
    const cases: Array<{
      kind: FilesystemCreationResult["kind"];
      result: FilesystemCreationResult;
      expected: string;
    }> = [
      {
        kind: "container",
        result: { kind: "container", path: "notes" },
        expected: `${ICONS.success} Created: ${ICONS.directory} notes (Folder)`,
      },
      {
        kind: "file",
        result: { kind: "file", path: "data.json" },
        expected: `${ICONS.success} Created: ${ICONS.file} data.json (File)`,
      },
      {
        kind: "markdown",
        result: { kind: "markdown", path: "notes.md" },
        expected: `${ICONS.success} Created: ${ICONS.page} notes.md (Page · Standalone Markdown)`,
      },
    ];

    for (const item of cases) {
      const output: string[] = [];
      expect(
        await runCreateFilesystemCommand(item.kind, item.result.path, {
          rootPath: "C:/root",
          platform: "win32",
          iconMode: "unicode",
          print: (line) => output.push(line),
          printError: () => {},
          create: async () => item.result,
        }),
      ).toBe(true);
      expect(output).toEqual([item.expected]);
    }
  });

  test("shows the full path when it runs from the filesystem's top folder", async () => {
    const top = parse(process.cwd()).root;
    const output: string[] = [];
    expect(
      await runCreateFilesystemCommand("container", join(top, "var/tmp/notes"), {
        rootPath: top,
        platform: "linux",
        iconMode: "unicode",
        print: (line) => output.push(line),
        printError: () => {},
        create: async () => ({ kind: "container", path: "var/tmp/notes" }),
      }),
    ).toBe(true);
    expect(output).toEqual([
      `${ICONS.success} Created: ${ICONS.directory} ${join(top, "var/tmp/notes")} (Directory)`,
    ]);
  });

  test("surfaces Core creation failures", async () => {
    const errors: string[] = [];
    for (const kind of ["file", "container"] as const) {
      expect(
        await runCreateFilesystemCommand(kind, "existing", {
          rootPath: "/root",
          iconMode: "ascii",
          print: () => {},
          printError: (line) => errors.push(line),
          create: async () => {
            throw new Error("target already exists");
          },
        }),
      ).toBe(false);
    }
    expect(errors).toEqual([
      "[!] Create file failed: target already exists",
      "[!] Create folder failed: target already exists",
    ]);
  });
});
