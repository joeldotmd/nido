import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createId, refreshNestCatalog } from "@nido/core";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";

const CLI = resolve(import.meta.dir, "..", "index.ts");
const COMMANDS = [
  ["list"],
  ["tree"],
  ["read", "big.txt"],
  ["find", "big"],
  ["find", "--text", "7"],
  ["inspect", "big.txt"],
  ["assess", "big.txt"],
  ["pages"],
  ["projects"],
  ["items", "plants"],
  ["fields", "plants/basil"],
  ["links", "--broken"],
  ["history"],
  ["trash", "list"],
];

let base = "";
let folder = "";
let env: Record<string, string> = {};

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "nido-results-output-"));
  const home = await buildSampleHome(join(base, "sample"), { variant: "demo" });
  folder = home.nests[0]!.path;
  env = await useTemporaryHome(temporaryLocatorEnv(join(base, "config")), home.homePath);
  // Later changes then show up in `nido history`.
  await refreshNestCatalog(folder);
  await mkdir(join(folder, "plants", "basil"), { recursive: true });
  await writeFile(
    join(folder, "plants", "page.md"),
    `---\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\n  collection:\n    fields:\n      Water:\n        type: text\n---\n`,
  );
  await writeFile(join(folder, "plants", "basil", "page.md"), "---\nWater: daily\n---\n");
  // Exceed the pipe buffer so the reader can close the pipe mid-write.
  await writeFile(join(folder, "big.txt"), "bean 7\n".repeat(100_000));
}, 30_000);

afterAll(() => rm(base, { recursive: true, force: true }));

async function run(args: string[], stdout: number | "pipe") {
  const child = spawn(process.execPath, [CLI, ...args, "--color", "never"], {
    cwd: folder,
    env: { ...process.env, ...env },
    stdio: ["ignore", stdout, "pipe"],
    windowsHide: true,
  });
  let stderr = "";
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  child.stdout?.once("data", () => child.stdout?.destroy());
  await once(child, "close");
  return { code: child.exitCode, stderr };
}

// Writes to /dev/full always fail with ENOSPC.
describe.skipIf(!existsSync("/dev/full"))("full disk", () => {
  test.each(COMMANDS.map((args) => [args]))(
    "nido %p reports a full disk once and exits with 1",
    async (args) => {
      const full = await open("/dev/full", "w");
      try {
        const { code, stderr } = await run(args, full.fd);
        expect(code).toBe(1);
        expect(stderr.trimEnd().split("\n")).toEqual([
          expect.stringMatching(/Unable to write the results: the disk is full\.$/),
        ]);
      } finally {
        await full.close();
      }
    },
    30_000,
  );
});

test("nido read exits quietly when the pipe closes", async () => {
  expect(await run(["read", "big.txt"], "pipe")).toEqual({ code: 0, stderr: "" });
}, 30_000);
