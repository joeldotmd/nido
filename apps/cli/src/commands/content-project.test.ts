import { describe, expect, test } from "bun:test";
import type { ProjectCreationResult } from "@nido/core";
import { getCliIcons } from "../ui/icons.js";
import { runCreateChildProjectCommand, runCreateProjectCommand } from "./content-project.js";

const ICONS = getCliIcons("unicode");

function projectResult(
  path: string,
  subtype: ProjectCreationResult["subtype"],
): ProjectCreationResult {
  return {
    id: "0199a00b-2d54-7000-8000-000000000001",
    subtype,
    page: {
      kind: "page",
      path,
      name: path.split("/").at(-1) ?? path,
      parentPath: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".",
      system: false,
      representation: "page-container",
      pagePath: `${path}/page.md`,
    },
  };
}

describe("content Project CLI", () => {
  test("renders Project creation with selected template configuration", async () => {
    const output: string[] = [];
    expect(
      await runCreateProjectCommand("app", "software", {
        rootPath: "/root",
        print: (line) => output.push(line),
        printError: () => {},
        iconMode: "unicode",
        create: async (_root, inputPath, options) =>
          projectResult(inputPath, options?.subtype ?? "general"),
      }),
    ).toBe(true);

    expect(output).toEqual([
      `${ICONS.success} Created: ${ICONS.project} app (Project)`,
      "Template: software",
      `Page path: ${ICONS.page} app/page.md`,
      "ID: 0199a00b-2d54-7000-8000-000000000001",
    ]);
  });

  test("routes child Project creation through the same Core operation", async () => {
    const output: string[] = [];
    expect(
      await runCreateChildProjectCommand("projects", "experiment", "research", {
        rootPath: "/root",
        print: (line) => output.push(line),
        printError: () => {},
        iconMode: "unicode",
        createChild: async (_root, parent, child, options) =>
          projectResult(`${parent}/${child}`, options?.subtype ?? "general"),
      }),
    ).toBe(true);

    expect(output).toContain("Template: research");
    expect(output).toContain(`In: ${ICONS.directory} projects`);
  });
});
