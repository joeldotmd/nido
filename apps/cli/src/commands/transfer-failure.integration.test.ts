import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { executeContentTransfer, type ContentTransferOperation } from "@nido/core";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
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
  { options = {}, beforeRun }: { options?: TransferCliOptions; beforeRun?(): Promise<void> } = {},
) {
  const lines: string[] = [];
  const ok = await runContentTransferCommand(
    operation,
    from,
    to,
    {
      rootPath: nest,
      sourceCwd: nest,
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
});
