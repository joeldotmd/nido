import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessStateFolder, openConnectedApps } from "@nido/core";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { runListApps, runRemoveApp, type ConnectedAppsDeps } from "./connected-apps.js";

const MINUTE_MS = 60_000;

let root = "";
let env: Record<string, string> = {};
let folder = "";

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-apps-"));
  const { homePath } = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), homePath);
  folder = accessStateFolder(homePath, { env })!;
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function run(command: (deps: ConnectedAppsDeps) => Promise<void>, now = Date.now()) {
  const lines: string[] = [];
  const errors: string[] = [];
  let exitCode = 0;
  await command({
    env,
    now: () => now,
    print: (line) => lines.push(line),
    printError: (line) => errors.push(line),
    setExitCode: (code) => {
      exitCode = code;
    },
  });
  return { lines, errors, exitCode };
}

test("lists each app in columns, the last used one first", async () => {
  const now = Date.now();
  await openConnectedApps(folder, { now: () => now - 5 * MINUTE_MS }).useLocalApp("claude-code");
  await openConnectedApps(folder, { now: () => now }).useLocalApp("codex-mcp-client");
  expect((await run(runListApps, now)).lines).toEqual([
    "Codex        codex        read-only  last used 1m ago",
    "Claude Code  claude-code  read-only  last used 5m ago",
  ]);
});

test("removes an app by the word in the list, without a question", async () => {
  await openConnectedApps(folder).useLocalApp("claude-code");
  expect(await run((deps) => runRemoveApp("claude-code", deps))).toEqual({
    lines: [
      "Removed Claude Code. It will be back in the list the next time you use it, with a read-only connection.",
    ],
    errors: [],
    exitCode: 0,
  });
  expect((await run(runListApps)).lines).toEqual(["No connected apps yet."]);
  expect(await run((deps) => runRemoveApp("claude-code", deps))).toEqual({
    lines: [],
    errors: [
      "Unable to remove `claude-code`: no connected app has this name. Run `nido mcp list` to see all names.",
    ],
    exitCode: 1,
  });
});
