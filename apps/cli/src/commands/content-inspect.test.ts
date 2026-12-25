import { describe, expect, test } from "bun:test";
import { join, parse } from "node:path";
import type { BasicContentNode, DiscoveryEntry } from "@nido/core";
import { getCliIcons } from "../ui/icons.js";
import { readMediaDetails, runContentInspectCommand } from "./content-inspect.js";

const CLI_ICONS = getCliIcons("unicode");

describe("content inspect CLI", () => {
  test("renders normalized Container output from Core", async () => {
    const output: string[] = [];
    const errors: string[] = [];
    const node: BasicContentNode = {
      kind: "container",
      path: "docs",
      name: "docs",
      parentPath: ".",
      system: false,
    };

    const success = await runContentInspectCommand("docs", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: (line) => errors.push(line),
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => node,
    });

    expect(success).toBe(true);
    expect(output).toEqual([
      `${CLI_ICONS.directory} docs`,
      "",
      `Type:   ${CLI_ICONS.directory} Directory`,
      "Path:   docs",
      `Parent: ${CLI_ICONS.directory} . (Current path)`,
    ]);
    expect(errors).toEqual([]);
  });

  test("renders File and system information from Core without reinterpreting it", async () => {
    const output: string[] = [];
    const node: BasicContentNode = {
      kind: "file",
      path: ".nido/state.json",
      name: "state.json",
      parentPath: ".nido",
      system: true,
    };

    const success = await runContentInspectCommand(".nido/state.json", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => node,
    });

    expect(success).toBe(true);
    expect(output[0]).toBe(`${CLI_ICONS.file} state.json`);
    expect(output).toContain(`Type:   ${CLI_ICONS.file} File`);
    expect(output).toContain(`System: ${CLI_ICONS.system} Yes`);
  });

  test("heads a Nido Page with its title, and renders its representation and page path", async () => {
    const output: string[] = [];
    const node: BasicContentNode = {
      kind: "page",
      path: "project",
      name: "project",
      parentPath: ".",
      system: false,
      representation: "page-container",
      pagePath: "project/page.md",
    };

    const success = await runContentInspectCommand("project", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => node,
      title: async () => "Launch Plan",
    });

    expect(success).toBe(true);
    expect(output).toEqual([
      `${CLI_ICONS.page} Launch Plan`,
      "",
      `Type:           ${CLI_ICONS.page} Page`,
      "Path:           project",
      `Parent:         ${CLI_ICONS.directory} . (Current path)`,
      "Representation: page-container",
      `Page path:      ${CLI_ICONS.page} project/page.md`,
    ]);
  });

  test("heads a Page with its name when its title can't be read, and still prints", async () => {
    const output: string[] = [];
    const errors: string[] = [];
    const node: BasicContentNode = {
      kind: "page",
      path: "project",
      name: "project",
      parentPath: ".",
      system: false,
      representation: "page-container",
      pagePath: "project/page.md",
    };

    const success = await runContentInspectCommand("project", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: (line) => errors.push(line),
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => node,
      title: async () => {
        throw new Error("EACCES: permission denied, open '/content/project/page.md'");
      },
    });

    expect(success).toBe(true);
    expect(output[0]).toBe(`${CLI_ICONS.page} project`);
    expect(output).toContain(`Page path:      ${CLI_ICONS.page} project/page.md`);
    expect(errors).toEqual([]);
  });

  test("shows full paths when it runs from the filesystem's top folder", async () => {
    // `/`, or the drive (`C:\`) on Windows. Core gives paths relative to it, with no leading `/`.
    const top = parse(process.cwd()).root;
    const output: string[] = [];
    const node: BasicContentNode = {
      kind: "page",
      path: "var/tmp/home/nests/notes",
      name: "notes",
      parentPath: "var/tmp/home/nests",
      system: false,
      representation: "page-container",
      pagePath: "var/tmp/home/nests/notes/page.md",
    };

    const success = await runContentInspectCommand(join(top, "var/tmp/home/nests/notes"), {
      rootPath: top,
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => node,
      title: async () => null,
    });

    expect(success).toBe(true);
    expect(output).toContain(`Path:           ${join(top, "var/tmp/home/nests/notes")}`);
    expect(output).toContain(
      `Parent:         ${CLI_ICONS.directory} ${join(top, "var/tmp/home/nests")}`,
    );
    expect(output).toContain(
      `Page path:      ${CLI_ICONS.page} ${join(top, "var/tmp/home/nests/notes/page.md")}`,
    );
  });

  test("renders Reference details from Core without resolving by path", async () => {
    const output: string[] = [];
    const node: DiscoveryEntry = {
      kind: "reference",
      path: "project.nido-ref",
      name: "project.nido-ref",
      parentPath: ".",
      system: false,
      referenceSchema: "nido.reference.v1",
      target: {
        id: "0199a00b-2d54-7000-8000-000000000001",
        path: "project",
      },
      label: "Project",
      resolution: "unchecked",
    };

    const success = await runContentInspectCommand("project.nido-ref", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => node,
    });

    expect(success).toBe(true);
    expect(output[0]).toBe(`${CLI_ICONS.reference} project.nido-ref`);
    expect(output.some((line) => line.includes(`${CLI_ICONS.reference} Reference`))).toBe(true);
    expect(output.some((line) => line.includes(`${CLI_ICONS.directory} project`))).toBe(true);
    expect(output.some((line) => line.includes(`${CLI_ICONS.unchecked} Unchecked`))).toBe(true);
  });

  test("renders symlink and invalid-reference discovery states", async () => {
    const symlinkOutput: string[] = [];
    const invalidOutput: string[] = [];
    const symlink: DiscoveryEntry = {
      entryKind: "symlink",
      path: "shortcut",
      name: "shortcut",
      parentPath: ".",
      system: false,
    };
    const invalid: DiscoveryEntry = {
      entryKind: "invalid-reference",
      path: "broken.nido-ref",
      name: "broken.nido-ref",
      parentPath: ".",
      system: false,
      error: "Invalid .nido-ref schema",
    };

    await runContentInspectCommand("shortcut", {
      rootPath: "/content",
      print: (line) => symlinkOutput.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => symlink,
    });
    await runContentInspectCommand("broken.nido-ref", {
      rootPath: "/content",
      print: (line) => invalidOutput.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => invalid,
    });

    expect(symlinkOutput[0]).toBe(`${CLI_ICONS.symlink} shortcut`);
    expect(invalidOutput[0]).toBe(`${CLI_ICONS.invalidReference} broken.nido-ref`);
    expect(
      invalidOutput.some((line) => line.includes(`${CLI_ICONS.warning} Invalid .nido-ref schema`)),
    ).toBe(true);
  });

  test("surfaces Core errors and returns false", async () => {
    const errors: string[] = [];
    const success = await runContentInspectCommand("../outside", {
      rootPath: "/content",
      print: () => {},
      printError: (line) => errors.push(line),
      iconMode: "unicode",
      inspect: async () => {
        throw new Error("Path escapes content root");
      },
    });

    expect(success).toBe(false);
    expect(errors).toEqual([
      `${CLI_ICONS.warning} Content inspect failed: Path escapes content root`,
    ]);
  });

  const fileNode = (name: string): BasicContentNode => ({
    kind: "file",
    path: `media/${name}`,
    name,
    parentPath: "media",
    system: false,
  });

  test("prints an audio file's details, with None for what it lacks", async () => {
    const output: string[] = [];
    const success = await runContentInspectCommand("media/song.mp3", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => fileNode("song.mp3"),
      mediaDetails: async () => ({
        audio: {
          title: "Evening Walk",
          artist: "Nido Sample Band",
          album: null,
          durationSeconds: 6.03,
          cover: { mediaType: "image/jpeg", size: 5006 },
        },
      }),
    });

    expect(success).toBe(true);
    expect(output.slice(5)).toEqual([
      "Title:    Evening Walk",
      "Artist:   Nido Sample Band",
      "Album:    None",
      "Duration: 0:06",
      "Cover:    image/jpeg, 5,006 bytes",
    ]);
  });

  test("prints a video's captions file, or None", async () => {
    for (const [path, shown] of [
      ["media/clip.vtt", "Captions: media/clip.vtt"],
      [null, "Captions: None"],
    ] as const) {
      const output: string[] = [];
      await runContentInspectCommand("media/clip.webm", {
        rootPath: "/content",
        print: (line) => output.push(line),
        printError: () => {},
        platform: "linux",
        iconMode: "unicode",
        inspect: async () => fileNode("clip.webm"),
        mediaDetails: async () => ({ captions: { path } }),
      });
      expect(output.at(-1)).toBe(shown);
    }
  });

  test("still prints the entry when its media can't be read", async () => {
    const output: string[] = [];
    const errors: string[] = [];
    const success = await runContentInspectCommand("media/song.mp3", {
      rootPath: "/content",
      print: (line) => output.push(line),
      printError: (line) => errors.push(line),
      platform: "linux",
      iconMode: "unicode",
      inspect: async () => fileNode("song.mp3"),
      mediaDetails: async () => {
        throw new Error('Content path is a symlink: "media/song.mp3"');
      },
    });

    expect(success).toBe(true);
    expect(output).toContain("Path:   media/song.mp3");
    expect(errors).toEqual([
      `${CLI_ICONS.warning} Unable to read media details: Content path is a symlink: "media/song.mp3"`,
    ]);
  });

  test("reads no media details, and no settings, for other entries", async () => {
    const settings = async () => {
      throw new Error("Settings read");
    };
    for (const node of [
      fileNode("notes.txt"),
      fileNode("photo.png"),
      { ...fileNode("song.mp3"), kind: "container" } as const,
    ]) {
      expect(await readMediaDetails("/content", node, settings)).toEqual({});
    }
  });
});
