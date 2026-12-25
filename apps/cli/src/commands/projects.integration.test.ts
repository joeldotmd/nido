import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { contentView, type HiddenFlags } from "./content-view.js";
import { runProjectsCommand } from "./projects.js";

const DIM = "\u001B[2m";

let root = "";
let nestPath = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-projects-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  nestPath = home.nests[0]!.path;
  // Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
});

afterEach(async () => {
  configureCliColor("never");
  await rm(root, { recursive: true, force: true });
});

async function projects(flags: HiddenFlags = {}, rootPath = nestPath) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runProjectsCommand({
    rootPath,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    iconMode: "ascii",
    showHidden: flags.showHidden ?? false,
    view: (nestRoot) => contentView(nestRoot, flags, env),
  });
  return { ok, out, err };
}

describe("nido projects", () => {
  test("lists the Nest's Projects by title and path, from any folder inside it", async () => {
    const expected = [
      "[PJ]  General Project   projects/general-project   (Project)",
      "[PJ]  Software Project  projects/software-project  (Project)",
    ];
    expect((await projects()).out).toEqual(expected);
    expect((await projects({}, join(nestPath, "areas", "health"))).out).toEqual(expected);
  });

  test("prints hidden Projects in their own dimmed group only with --show-hidden", async () => {
    expect((await projects({ showHidden: true })).out).toEqual([
      "[PJ]  General Project   projects/general-project   (Project)",
      "[PJ]  Software Project  projects/software-project  (Project)",
      "",
      "Hidden projects (1)",
      "[PJ]  Old Project       .archive/old-project       (Project)",
    ]);

    configureCliColor("always");
    const { out } = await projects({ showHidden: true });
    expect(out[3]).toStartWith(DIM);
    expect(out[4]).toStartWith(DIM);
    expect(out[0]).not.toStartWith(DIM);
  });

  test("follows the hidden-file flags", async () => {
    // Core sorts Projects by name, wherever they are.
    expect((await projects({ hideDotfiles: false })).out).toEqual([
      "[PJ]  General Project   projects/general-project   (Project)",
      "[PJ]  Old Project       .archive/old-project       (Project)",
      "[PJ]  Software Project  projects/software-project  (Project)",
    ]);
    expect((await projects({ hide: ["projects/software-*"] })).out).toEqual([
      "[PJ]  General Project  projects/general-project  (Project)",
    ]);
  });

  test("refuses a folder outside a Nest", async () => {
    const result = await projects({}, root);
    expect(result.ok).toBe(false);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([
      "[!] Projects failed: Current path is not inside a registered Nido Nest",
    ]);
  });
});
