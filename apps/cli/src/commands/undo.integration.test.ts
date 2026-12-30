import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { listTrash, UndoError } from "@nido/core";
import {
  buildSampleHome,
  temporaryLocatorEnv,
  useTemporaryHome,
  type SampleNest,
} from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { runContentTransferCommand } from "./content-transfer.js";
import { runTrashAdd } from "./trash.js";
import { runUndoCommand, stepLine } from "./undo.js";

const CLI = resolve(import.meta.dir, "..", "index.ts");
const ID = "[0-9a-f-]{36}";

let root = "";
let nest: SampleNest;
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-undo-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  nest = home.nests[0]!;
  await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "boarding pass");
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
});

afterEach(async () => {
  configureCliColor("never");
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

/** The ID in a "Run `nido undo <id>` to …" line. */
function idIn(line: string | undefined): string {
  const id = line?.match(new RegExp(`nido undo (${ID})`))?.[1];
  if (!id) throw new Error(`no undo ID in ${line}`);
  return id;
}

async function move(from: string, to: string): Promise<string> {
  const { out, print, printError } = output();
  const ok = await runContentTransferCommand("move", from, to, {
    rootPath: nest.path,
    sourceCwd: nest.path,
    print,
    printError,
    iconMode: "none",
  });
  expect(ok).toBe(true);
  expect(out[0]).toBe(`Moved \`${from}\` to \`${to}\``);
  expect(out[1]).toMatch(new RegExp(`^Run \`nido undo ${ID}\` to undo it\\.$`));
  return idIn(out[1]);
}

const undo = async (id: string) => {
  const result = output();
  const ok = await runUndoCommand(id, { nestRootPath: nest.path, ...result });
  return { ok, out: result.out, err: result.err };
};

describe("nido undo", () => {
  test("moves a moved item back, says what it did, and how to redo it", async () => {
    const id = await move("inbox/boarding-pass.pdf", "archive/boarding-pass.pdf");

    const undone = await undo(id);

    expect(undone.ok).toBe(true);
    expect(undone.err).toEqual([]);
    expect(undone.out[0]).toBe("Moved `archive/boarding-pass.pdf` to `inbox/boarding-pass.pdf`");
    expect(undone.out[1]).toMatch(new RegExp(`^Run \`nido undo ${ID}\` to redo it\\.$`));
    expect(existsSync(join(nest.path, "inbox/boarding-pass.pdf"))).toBe(true);

    const redone = await undo(idIn(undone.out[1]));

    expect(redone.out[0]).toBe("Moved `inbox/boarding-pass.pdf` to `archive/boarding-pass.pdf`");
    expect(existsSync(join(nest.path, "archive/boarding-pass.pdf"))).toBe(true);
  });

  test("restores an item `nido trash add` moved to trash, by the ID it printed", async () => {
    const added = output();
    await runTrashAdd("inbox/boarding-pass.pdf", { cwd: nest.path, ...added, env });

    const undone = await undo(idIn(added.out[1]));

    expect(undone.out[0]).toBe("Restored `inbox/boarding-pass.pdf`");
    expect(await readFile(join(nest.path, "inbox/boarding-pass.pdf"), "utf8")).toBe(
      "boarding pass",
    );
    expect(await listTrash(nest.path)).toEqual([]);
  });

  test("refuses, in Core's words, when the item changed since, and changes nothing", async () => {
    const id = await move("inbox/boarding-pass.pdf", "archive/boarding-pass.pdf");
    await writeFile(join(nest.path, "archive/boarding-pass.pdf"), "a new boarding pass");

    const undone = await undo(id);

    expect(undone).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to undo: `archive/boarding-pass.pdf` has changed since the original command ran.",
      ],
    });
    expect(existsSync(join(nest.path, "inbox/boarding-pass.pdf"))).toBe(false);
  });

  test("an undo that stops partway says what it did and how to finish it", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const UNDO_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f72";
    const ok = await runUndoCommand("019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f71", {
      nestRootPath: nest.path,
      print: (line) => out.push(line),
      printError: (line) => err.push(line),
      undo: async () => {
        throw new UndoError("incomplete", "Unable to finish the undo. The disk is full.", {
          id: UNDO_ID,
          undid: "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f71",
          steps: [{ action: "move", id: UNDO_ID, from: "archive/a.md", to: "inbox/a.md" }],
        });
      },
    });

    expect(ok).toBe(false);
    expect(out).toEqual([
      "Moved `archive/a.md` to `inbox/a.md`",
      `Run \`nido recover ${UNDO_ID}\` to finish it.`,
    ]);
    expect(err).toEqual(["Unable to finish the undo. The disk is full."]);
  });

  test("runs as `nido undo <id> --nest <name>`, and exits 1 for an ID no change has", async () => {
    const id = await move("inbox/boarding-pass.pdf", "archive/boarding-pass.pdf");
    const run = (args: string[]) =>
      spawnSync(process.execPath, [CLI, "undo", ...args, "--nest", nest.displayName], {
        cwd: root,
        env: { ...process.env, ...env, NO_COLOR: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
      });

    const undone = run([id]);
    expect(undone.stderr).toBe("");
    expect(undone.status).toBe(0);
    expect(undone.stdout.trim().split("\n")[0]).toBe(
      "Moved `archive/boarding-pass.pdf` to `inbox/boarding-pass.pdf`",
    );

    const unknown = run(["019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f71"]);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr.trim()).toBe(
      "Unable to undo `019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f71`: no change in this Nest has this ID.",
    );
  });

  test("a move to another Nest prints a line that undoes it from anywhere, and works in both", async () => {
    const home = await buildSampleHome(join(root, "two-nests"), { variant: "full" });
    const [from, to] = home.nests;
    if (!from || !to) throw new Error("expected two sample Nests");
    await useTemporaryHome(env, home.homePath);
    const toName = basename(to.path);
    const run = (cwd: string, args: string[]) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
        cwd,
        env: { ...process.env, ...env, NO_COLOR: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
      });
      expect([status, stderr]).toEqual([0, ""]);
      return stdout.trim().split("\n");
    };
    await mkdir(join(from.path, "travel"));
    const pass = join(from.path, "travel/pass.pdf");
    await writeFile(pass, "boarding pass");
    const moved = run(root, ["move", pass, "pass.pdf", "--nest", toName]);
    const line = new RegExp(`^Run \`nido (undo ${ID} --nest ${toName})\` to undo it\\.$`);
    const printed = line.exec(moved[1] ?? "")?.[1];
    if (!printed) throw new Error(`no undo line in ${moved.join("\n")}`);
    expect(existsSync(pass)).toBe(false);

    const undone = run(root, printed.split(" "));

    expect(undone[0]).toBe(
      `Moved \`pass.pdf\` from \`${to.displayName}\` to \`travel/pass.pdf\` in \`${from.displayName}\``,
    );
    expect(existsSync(pass)).toBe(true);
    const redone = run(from.path, ["undo", idIn(undone[1])]);
    expect(redone[0]).toBe(
      `Moved \`travel/pass.pdf\` from \`${from.displayName}\` to \`pass.pdf\` in \`${to.displayName}\``,
    );
    expect(existsSync(pass)).toBe(false);
    expect(existsSync(join(to.path, "pass.pdf"))).toBe(true);
  }, 30_000);
});

test("says where moved blocks are after an undo", () => {
  const line = (blocks: "restored" | "removed" | "unconfirmed", ...kept: string[]) =>
    stepLine({ action: "move-blocks", id: "x", path: "trip", blocks, kept });
  expect(line("restored")).toBe("Restored blocks to `trip`");
  expect(line("restored", "lisbon")).toBe("Restored blocks to `trip`. A copy remains in `lisbon`");
  expect(line("removed")).toBe("Moved blocks out of `trip`");
  expect(line("unconfirmed", "lisbon")).toBe(
    "`trip` changed before the undo finished, so Nido didn't remove the blocks from `lisbon`",
  );
  expect(line("unconfirmed")).toBe(
    "`trip` changed before the undo finished. Check it for the blocks",
  );
});
