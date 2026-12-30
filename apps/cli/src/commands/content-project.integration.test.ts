import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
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

  test("accepts any title that produces a valid folder name", async () => {
    // Windows treats backslashes as path separators.
    const title = process.platform === "win32" ? "y".repeat(300) : `a\\b${"y".repeat(300)}`;
    expect(await runCreateProjectCommand(title, "general", deps())).toBe(true);
  });

  // Set the path to `page.md` at the 4,095-byte Linux limit so `planning` exceeds it.
  test.skipIf(process.platform !== "linux")(
    "removes the project folder if applying the template fails",
    async () => {
      const room = 4095 - "/trip/page.md".length;
      let deep = root;
      while (room - deep.length > 201) deep = join(deep, "d".repeat(100));
      deep = join(deep, "d".repeat(room - deep.length - 1));
      await mkdir(deep, { recursive: true });
      const errors: string[] = [];
      const ok = await runCreateProjectCommand("Trip", "general", {
        ...deps(),
        rootPath: deep,
        printError: (line) => errors.push(line),
      });
      expect(ok).toBe(false);
      expect(errors[0]).toContain("Create Project failed: ENAMETOOLONG");
      expect(await readdir(deep)).toEqual([]);
    },
  );
});
