import { describe, expect, test } from "bun:test";
import type {
  ChildPageCreationResult,
  PageCreationResult,
  ProjectPromotionResult,
} from "@nido/core";
import { getCliIcons } from "../ui/icons.js";
import {
  runConvertContentCommand,
  runCreateChildPageCommand,
  runCreatePageCommand,
} from "./content-page.js";

const CLI_ICONS = getCliIcons("unicode");

function pageResult(path: string): PageCreationResult {
  return {
    id: "0199a00b-2d54-7000-8000-000000000001",
    page: {
      kind: "page",
      path,
      name: path,
      parentPath: ".",
      system: false,
      representation: "page-container",
      pagePath: `${path}/page.md`,
    },
  };
}

describe("content Page CLI", () => {
  test("renders create and convert results returned by Core", async () => {
    const createOutput: string[] = [];
    const convertOutput: string[] = [];

    expect(
      await runCreatePageCommand("notes", {
        rootPath: "/root",
        print: (line) => createOutput.push(line),
        printError: () => {},
        iconMode: "unicode",
        create: async () => pageResult("notes"),
      }),
    ).toBe(true);
    expect(createOutput).toEqual([
      `${CLI_ICONS.success} Created: ${CLI_ICONS.page} notes (Page)`,
      `Page path: ${CLI_ICONS.page} notes/page.md`,
      "ID: 0199a00b-2d54-7000-8000-000000000001",
    ]);

    expect(
      await runConvertContentCommand("project", "page", {
        rootPath: "/root",
        print: (line) => convertOutput.push(line),
        printError: () => {},
        platform: "linux",
        iconMode: "unicode",
        inspect: async () => ({
          kind: "container",
          path: "project",
          name: "project",
          parentPath: ".",
          system: false,
        }),
        convertPage: async () => pageResult("project"),
      }),
    ).toBe(true);
    expect(convertOutput[0]).toBe(
      `Converted: ${CLI_ICONS.directory} project (Directory) -> ${CLI_ICONS.page} project (Page)`,
    );
  });

  test("treats existing Pages as already converted", async () => {
    const output: string[] = [];
    expect(
      await runConvertContentCommand("notes.md", "page", {
        rootPath: "/root",
        print: (line) => output.push(line),
        printError: () => {},
        platform: "linux",
        iconMode: "unicode",
        inspect: async () => ({
          kind: "page",
          path: "notes.md",
          name: "notes.md",
          parentPath: ".",
          system: false,
          representation: "standalone-markdown",
          pagePath: "notes.md",
        }),
      }),
    ).toBe(true);

    expect(output).toEqual([`Already a Page: ${CLI_ICONS.page} notes.md (Page)`, "Changes: None"]);
  });

  test("converts an existing Container to Project and treats canonical Projects as idempotent", async () => {
    const convertedOutput: string[] = [];
    const projectResult: ProjectPromotionResult = {
      ...pageResult("existing"),
      reused: false,
    };
    expect(
      await runConvertContentCommand("existing", "project", {
        rootPath: "/root",
        print: (line) => convertedOutput.push(line),
        printError: () => {},
        platform: "linux",
        iconMode: "unicode",
        inspect: async () => ({
          kind: "container",
          path: "existing",
          name: "existing",
          parentPath: ".",
          system: false,
        }),
        convertProject: async () => projectResult,
      }),
    ).toBe(true);
    expect(convertedOutput[0]).toContain("->");
    expect(convertedOutput[0]).toContain(`${getCliIcons("unicode").project} existing (Project)`);

    const reusedOutput: string[] = [];
    expect(
      await runConvertContentCommand("existing", "project", {
        rootPath: "/root",
        print: (line) => reusedOutput.push(line),
        printError: () => {},
        platform: "linux",
        iconMode: "unicode",
        inspect: async () => pageResult("existing").page,
        convertProject: async () => ({ ...projectResult, reused: true }),
      }),
    ).toBe(true);
    expect(reusedOutput[0]).toBe(
      `Already a Project: ${getCliIcons("unicode").project} existing (Project)`,
    );
    expect(reusedOutput).toContain("Changes: None");
  });

  test("renders parent conversion from Core for child creation", async () => {
    const output: string[] = [];
    const result: ChildPageCreationResult = {
      ...pageResult("manual/child"),
      parentPath: "manual",
      parentConverted: true,
    };

    const success = await runCreateChildPageCommand("manual.md", "child", {
      rootPath: "/root",
      print: (line) => output.push(line),
      printError: () => {},
      iconMode: "unicode",
      createChild: async () => result,
    });

    expect(success).toBe(true);
    expect(output).toContain(`In: ${CLI_ICONS.directory} manual`);
    expect(output).toContain(`Converted existing Page: ${CLI_ICONS.success} Yes`);
  });
});
