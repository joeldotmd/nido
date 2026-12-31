import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { executeContentTransfer, type ContentTransferOperation } from "@nido/core";
import { canLockFolders } from "@nido/core/testing";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runContentTransferCommand, type TransferCliOptions } from "./content-transfer.js";

let nest = "";

beforeEach(async () => {
  nest = await realpath(await mkdtemp(join(tmpdir(), "nido-cli-transfer-failure-")));
  await mkdir(join(nest, ".nido"));
  await mkdir(join(nest, "trips/rome"), { recursive: true });
  await writeFile(join(nest, "trips/rome/plan.md"), "# Plan\n");
  await writeFile(join(nest, "notes.md"), "# Notes\n");
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

async function errors(
  operation: ContentTransferOperation,
  from: string,
  to: string,
  {
    options = {},
    beforeRun,
    cwd = nest,
  }: { options?: TransferCliOptions; beforeRun?(): Promise<void>; cwd?: string } = {},
) {
  const lines: string[] = [];
  const ok = await runContentTransferCommand(
    operation,
    from,
    to,
    {
      rootPath: cwd,
      sourceCwd: cwd,
      print: () => undefined,
      printError: (line) => lines.push(line),
      iconMode: "none",
      nestName: async () => null,
      execute: async (plan, approval) => {
        await beforeRun?.();
        return executeContentTransfer(plan, approval);
      },
    },
    { yes: true, ...options },
  );
  expect(ok).toBe(false);
  return lines;
}

describe("blocked moves and copies", () => {
  test("explain why the source or destination can't be used", async () => {
    expect(await errors("move", "gone.md", "trips/gone.md")).toEqual([
      "Unable to move `gone.md`: it doesn't exist",
    ]);
    expect(await errors("move", "trips", "trips/rome/trips")).toEqual([
      "Unable to move `trips`: a folder can't be moved into itself",
    ]);
    expect(await errors("copy", "trips", "trips/rome/trips")).toEqual([
      "Unable to copy `trips`: a folder can't be copied into itself",
    ]);
    expect(await errors("copy", "notes.md", "archive/notes.md")).toEqual([
      "Unable to copy `notes.md`: the folder `archive` doesn't exist",
    ]);
    expect(await errors("move", "notes.md", ".nido/notes.md")).toEqual([
      "Unable to move `notes.md`: items can't be moved into `.nido`",
    ]);
    expect(await errors("move", "notes.md", "../notes.md")).toEqual([
      "Unable to move `notes.md`: `../notes.md` is outside the current folder",
    ]);
    expect(
      await errors("move", "trips/rome/plan.md", "trips", { options: { ifTaken: "replace" } }),
    ).toEqual(["Unable to move `trips/rome/plan.md`: it would replace itself or a folder it's in"]);
  });

  test.skipIf(process.platform === "win32")("name the symlink inside the folder", async () => {
    await symlink("plan.md", join(nest, "trips/rome/link.md"));
    expect(await errors("move", "trips", "journeys")).toEqual([
      "Unable to move `trips`: `rome/link.md` is a symlink",
    ]);
  });

  test("suggest trying again when the source changes after planning", async () => {
    const lines = await errors("move", "notes.md", "trips/notes.md", {
      beforeRun: () => writeFile(join(nest, "notes.md"), "# Changed\n"),
    });
    expect(lines).toEqual([
      "Transfer blocked",
      "  Unable to move `notes.md`: it has changed on disk. Try again.",
    ]);
  });

  test("name the current folder when a name is taken below the Nest's top folder", async () => {
    const cwd = join(nest, "trips/rome");
    const line = "Unable to move `../../notes.md`: “plan.md” already exists in the current folder.";
    expect(
      await errors("move", "../../notes.md", "plan.md", { cwd, options: { dryRun: true } }),
    ).toEqual([line]);
    expect(await errors("move", "../../notes.md", "plan.md", { cwd })).toEqual([
      line,
      "Add `--keep-both` or `--replace`.",
    ]);
  });

  test.skipIf(!canLockFolders)("name the item inside a folder that can't be read", async () => {
    const file = join(nest, "trips/rome/plan.md");
    const folder = join(nest, "trips/rome");
    await chmod(file, 0o000);
    try {
      expect(await errors("move", "trips/", "journeys")).toEqual([
        "Unable to move `trips/`: you don't have permission to read `trips/rome/plan.md`",
      ]);
      expect(await errors("copy", "trips/rome/plan.md", "plan.md")).toEqual([
        "Unable to copy `trips/rome/plan.md`: permission denied",
      ]);
      await chmod(folder, 0o000);
      expect(await errors("copy", "trips", "journeys")).toEqual([
        "Unable to copy `trips`: you don't have permission to read `trips/rome`",
      ]);
      expect(await errors("move", "trips/rome", "journeys")).toEqual([
        "Unable to move `trips/rome`: permission denied",
      ]);
    } finally {
      await chmod(folder, 0o755);
      await chmod(file, 0o644);
    }
  });

  test.skipIf(!canLockFolders)("name a repository's `.git` that can't be read", async () => {
    const git = join(nest, "trips/.git");
    await mkdir(git);
    await writeFile(join(git, "HEAD"), "ref: refs/heads/main\n");
    await chmod(git, 0o000);
    try {
      expect(await errors("move", "trips", "journeys")).toEqual([
        "Unable to move `trips`: you don't have permission to read `trips/.git`",
      ]);
    } finally {
      await chmod(git, 0o755);
    }
  });
});
