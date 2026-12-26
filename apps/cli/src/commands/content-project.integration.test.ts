import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCreateChildProjectCommand, runCreateProjectCommand } from "./content-project.js";

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-cli-create-project-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const deps = () => ({
  rootPath: root,
  print: () => {},
  printError: () => {},
  iconMode: "ascii" as const,
});

describe("nido create project", () => {
  test("names the Project's folder from the title and saves the title as typed", async () => {
    expect(await runCreateProjectCommand("Garden Plan", "general", deps())).toBe(true);
    const page = await readFile(join(root, "garden-plan/page.md"), "utf8");
    expect(page).toContain("title: Garden Plan");
    expect(page).toContain("name: garden-plan");
    expect(page).toContain("role: project");
  });

  test("a taken name is numbered, inside a folder too", async () => {
    await runCreateProjectCommand("Garden Plan", "general", deps());
    expect(await runCreateChildProjectCommand(".", "Garden Plan", "general", deps())).toBe(true);
    expect(await readFile(join(root, "garden-plan-2/page.md"), "utf8")).toContain(
      "title: Garden Plan",
    );
  });
});
