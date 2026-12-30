import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildSampleHome,
  canLockFolders,
  temporaryLocatorEnv,
  useTemporaryHome,
  writeGitRepository,
} from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { contentView, type ViewFlags } from "./content-view.js";
import { runFindCommand } from "./find.js";

let root = "";
let nest = "";
let shop = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-find-pattern-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  nest = home.nests[0]!.path;
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
  shop = join(root, "seed-shop");
  await mkdir(join(shop, "src"), { recursive: true });
  await mkdir(join(shop, "scripts"));
  await mkdir(join(shop, "coverage"));
  await writeFile(join(shop, "src", "cart.ts"), "");
  await writeFile(join(shop, "src", "Checkout.TS"), "");
  await writeFile(join(shop, "scripts", "stock.js"), "");
  await writeFile(join(shop, "coverage", "sorter.js"), "");
  await writeFile(join(shop, ".gitignore"), "coverage/\n");
  await writeGitRepository(shop);
}, 15_000);

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function find(name: string, rootPath: string, flags: ViewFlags = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runFindCommand(name, {
    rootPath,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    platform: "linux",
    iconMode: "none",
    view: (searchRoot, defaults) => contentView(searchRoot, { ...defaults, ...flags }, env),
  });
  return { ok, out, err };
}

describe("nido find with a pattern", () => {
  test("matches paths from the Nest's top even when run in a subfolder", async () => {
    const all = await find("NOTES*.log", join(nest, "areas"));
    expect(all).toEqual({ ok: true, out: ["notes.log  inbox/notes.log  (File)"], err: [] });
    expect((await find("inbox/*.log", join(nest, "areas"))).out).toEqual(all.out);
    expect((await find("areas/*.log", nest)).out).toEqual(["No matches."]);
  });

  test("matches brackets literally when the name has no *", async () => {
    await writeFile(join(nest, "inbox", "[draft] plan.txt"), "");
    expect((await find("[draft] plan", nest)).out).toEqual([
      "[draft] plan.txt  inbox/[draft] plan.txt  (File)",
    ]);
  });

  test("limits searches outside a Nest to the current folder and its subfolders", async () => {
    expect((await find("src/**/*.ts", shop)).out).toEqual([
      "cart.ts      src/cart.ts      (File)",
      "Checkout.TS  src/Checkout.TS  (File)",
    ]);
    expect((await find("stock", shop)).out).toEqual(["stock.js  scripts/stock.js  (File)"]);
    expect((await find("*.ts", join(shop, "scripts"))).out).toEqual(["No matches."]);
    expect(await readdir(shop)).not.toContain(".nido");
  });

  test("hides Git-ignored files by default outside a Nest", async () => {
    expect((await find("*.js", shop)).out).toEqual(["stock.js  scripts/stock.js  (File)"]);
    expect((await find("*.js", shop, { hideGitIgnored: false })).out).toEqual([
      "sorter.js  coverage/sorter.js  (File · Ignored)",
      "stock.js   scripts/stock.js    (File)",
    ]);
  });

  test.each([
    ["src/[ab*", 'it has a "[" without its "]"'],
    ["*.{ts,tsx", 'it has a "{" without its "}"'],
    ["/src/*.ts", "remove the first `/`"],
    ["!*.ts", "remove the first `!`"],
    ["src/*/", "remove the last `/`"],
    ["src\\*.ts", "replace `\\` with `/`"],
    ["../*.ts", "remove `../`"],
  ])("explains why %s is invalid inside and outside a Nest", async (pattern, reason) => {
    const err = [`Unable to use pattern \`${pattern}\`: ${reason}.`];
    expect(await find(pattern, shop)).toEqual({ ok: false, out: [], err });
    expect(await find(pattern, nest)).toEqual({ ok: false, out: [], err });
  });

  test("outside a Nest, refuses to search inside .git or .nido", async () => {
    await mkdir(join(shop, ".nido"));
    const err = ["Unable to search inside `.git` or `.nido`. Choose another folder."];
    expect(await find("*", join(shop, ".git"))).toEqual({ ok: false, out: [], err });
    expect(await find("stock", join(shop, ".nido"))).toEqual({ ok: false, out: [], err });
  });

  test.skipIf(!canLockFolders).each([
    ["listed", 0o300],
    ["opened", 0o000],
  ])("reports a permission error if a folder outside a Nest can't be %s", async (_what, mode) => {
    const err = ["Unable to search this folder: permission denied."];
    await chmod(shop, mode);
    try {
      expect(await find("*.ts", shop)).toEqual({ ok: false, out: [], err });
      expect(await find("cart", shop)).toEqual({ ok: false, out: [], err });
    } finally {
      await chmod(shop, 0o755);
    }
  });
});
