import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_HOME_MESSAGE } from "@nido/core";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { enterNest } from "./nest-target.js";

let root = "";
let workPath = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-nest-target-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "full" });
  workPath = home.nests[1]!.path;
  // Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function enter(name: string, enterEnv = env) {
  const folders: string[] = [];
  const err: string[] = [];
  const ok = await enterNest(name, {
    env: enterEnv,
    chdir: (path) => folders.push(path),
    printError: (line) => err.push(line),
  });
  return { ok, folders, err };
}

describe("--nest", () => {
  test("moves to the named Nest's top folder", async () => {
    expect(await enter("Work")).toEqual({ ok: true, folders: [workPath], err: [] });
  });

  test("explains a name no Nest has, or a missing Home, and stays put", async () => {
    expect(await enter("garden")).toEqual({
      ok: false,
      folders: [],
      err: ['Unable to find a Nest named "garden".'],
    });
    const noHome = temporaryLocatorEnv(join(root, "no-config"));
    expect((await enter("work", noHome)).err).toEqual([NO_HOME_MESSAGE]);
  });
});
