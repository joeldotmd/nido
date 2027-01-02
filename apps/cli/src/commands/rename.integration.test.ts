import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createItem } from "@nido/core";
import { buildSampleHome, nodeFileSystem, type SampleNest } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { runRenameCommand } from "./rename.js";
import { runRecoverCommand } from "./transfer-recover.js";
import { runUndoCommand } from "./undo.js";

let root = "";
let nest: SampleNest;

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-rename-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  nest = home.nests[0]!;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function output() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    print: (line: string) => out.push(line),
    printError: (line: string) => err.push(line),
  };
}

describe("nido rename", () => {
  test("saves the title, renames the folder and says how to undo it", async () => {
    await createItem(nest.path, { kind: "page", folder: "." });
    const io = output();
    expect(await runRenameCommand("untitled", "Trip plan", { cwd: nest.path, ...io })).toBe(true);
    expect(io.out[0]).toBe("Renamed `untitled` to `trip-plan` and set the title to “Trip plan”");
    const id = /nido undo ([0-9a-f-]{36})/u.exec(io.out[1] ?? "")?.[1];
    expect(id).toBeDefined();
    expect(await readFile(join(nest.path, "trip-plan/page.md"), "utf8")).toContain(
      "title: Trip plan",
    );

    const undone = output();
    expect(await runUndoCommand(id!, { nestRootPath: nest.path, ...undone })).toBe(true);
    expect(undone.out[0]).toBe("Moved `trip-plan` to `untitled`");
    expect(existsSync(join(nest.path, "untitled/page.md"))).toBe(true);
    expect(await readFile(join(nest.path, "untitled/page.md"), "utf8")).toContain(
      "title: Untitled",
    );
  });

  test("works from a folder inside the Nest, with a path from there", async () => {
    await createItem(nest.path, { kind: "page", folder: "inbox" });
    const io = output();
    expect(
      await runRenameCommand("untitled", "Receipts", { cwd: join(nest.path, "inbox"), ...io }),
    ).toBe(true);
    expect(io.out[0]).toBe(
      "Renamed `inbox/untitled` to `inbox/receipts` and set the title to “Receipts”",
    );
  });

  test("numbers the folder when its name is taken, and prints the new path", async () => {
    await createItem(nest.path, { kind: "page", folder: ".", name: "Notes" });
    await createItem(nest.path, { kind: "page", folder: "." });
    const io = output();
    expect(await runRenameCommand("untitled", "Notes", { cwd: nest.path, ...io })).toBe(true);
    expect(io.out[0]).toBe("Renamed `untitled` to `notes-2` and set the title to “Notes”");
    expect(io.err).toEqual([]);
  });

  test("names the recover command when the move stops partway, and recovering finishes it", async () => {
    await createItem(nest.path, { kind: "page", folder: "." });
    const io = output();
    // Stop after the original `page.md` is removed but before its folder is.
    const stop = spyOn(nodeFileSystem, "removeDirectory").mockRejectedValue(new Error("stopped"));
    const renamed = await runRenameCommand("untitled", "Trip plan", {
      cwd: nest.path,
      nestName: async () => "work",
      ...io,
    }).finally(() => stop.mockRestore());
    expect(renamed).toBe(false);
    expect(io.err[0]).toBe("Unable to rename `untitled`: stopped");
    const id = /^Recovery is required: run `nido recover ([0-9a-f-]{36}) --nest work`\.$/u.exec(
      io.err[1] ?? "",
    )?.[1];
    expect(id).toBeDefined();

    expect(await runRecoverCommand(id!, { nestRootPath: nest.path, ...output() })).toBe(true);
    expect(existsSync(join(nest.path, "untitled"))).toBe(false);
    expect(await readFile(join(nest.path, "trip-plan/page.md"), "utf8")).toContain(
      "title: Trip plan",
    );
  });

  test("refuses a Markdown file, and says why", async () => {
    await writeFile(join(nest.path, "loose.md"), "# Loose\n");
    const file = output();
    expect(await runRenameCommand("loose.md", "Loose", { cwd: nest.path, ...file })).toBe(false);
    expect(file.err[0]).toContain("use `nido move` to rename a standalone Markdown file");
  });

  test("refuses outside a Nest", async () => {
    const io = output();
    expect(await runRenameCommand("x", "Y", { cwd: root, ...io })).toBe(false);
    expect(io.err[0]).toContain("outside a registered Nido Nest");
  });
});
