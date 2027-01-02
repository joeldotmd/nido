import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rename, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessStateFolder, createPairing, openAccess, openConnectedApps } from "@nido/core";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { formatDisplayPath, formatShellPath } from "../ui/setup-format.js";
import { configureCliColor } from "../ui/style.js";
import { runListApps, runRemoveApp, runSetApp, type ConnectedAppsDeps } from "./connected-apps.js";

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

async function run(
  command: (deps: ConnectedAppsDeps) => Promise<void>,
  { now = Date.now(), interactive = false } = {},
) {
  const lines: string[] = [];
  const errors: string[] = [];
  let exitCode = 0;
  await command({
    env,
    interactive,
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
  expect((await run(runListApps, { now })).lines).toEqual([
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

const set = (word: string, choice: string, { yes = false, interactive = false } = {}) =>
  run((deps) => runSetApp(word, choice, { yes }, deps), { interactive });
const refused = (error: string) => ({ lines: [], errors: [error], exitCode: 1 });
const rights = async () => (await openConnectedApps(folder).list())[0]?.rights;
const ALLOWED = [
  "Claude Code can now make changes in your Nests and repositories.",
  "Run `nido mcp set claude-code read` to make Claude Code's connection read-only again.",
];

test("allows changes when someone types it in a terminal, and turns them off again", async () => {
  await openConnectedApps(folder).useLocalApp("claude-code");
  for (let time = 0; time < 2; time += 1) {
    expect((await set("claude-code", "write", { interactive: true })).lines).toEqual(ALLOWED);
  }
  expect((await run(runListApps)).lines[0]).toContain("can make changes");
  for (let time = 0; time < 2; time += 1) {
    expect((await set("claude-code", "read")).lines).toEqual([
      "Claude Code's connection is now read-only.",
    ]);
  }
  expect(await rights()).toEqual(["read"]);
});

test("asks for a human's yes without a terminal, and takes `--yes`", async () => {
  await openConnectedApps(folder).useLocalApp("claude-code");
  expect(await set("claude-code", "write")).toEqual(
    refused(
      "Unable to change access for `claude-code`: a human must confirm this first. Ask the user whether Claude Code may create, edit, move, and rename files in their Nests and repositories. If they say yes, run `nido mcp set claude-code write --yes`.",
    ),
  );
  expect(await rights()).toEqual(["read"]);
  expect((await set("claude-code", "write", { yes: true })).lines).toEqual(ALLOWED);
});

test("refuses an unknown choice and an app that isn't listed", async () => {
  expect(await set("chatgpt", "on")).toEqual(
    refused(
      "Unable to change access for `chatgpt`: `on` isn't a valid choice. Use `read` or `write`.",
    ),
  );
  expect(await set("chatgtp", "write")).toEqual(
    refused(
      "Unable to change access for `chatgtp`: no connected app has this name. Run `nido mcp list` to see all names.",
    ),
  );
});

test("shows an app that asks to make changes, and `read` declines it", async () => {
  const apps = openConnectedApps(folder);
  const access = await openAccess(folder);
  const { link } = await createPairing(folder);
  const host = "127.0.0.1:6436";
  const browser = { visitor: "local", browser: "Chrome on Mac", origin: `http://${host}`, host };
  await access.signIn({ proof: { link }, ...browser });
  const { id } = await apps.useLocalApp("claude-code");
  await apps.askForChanges(id, []);
  expect((await run(runListApps)).lines.at(-1)).toBe(
    "Claude Code requested access to make changes. Run `nido mcp set claude-code write` to allow this.",
  );
  await set("claude-code", "read");
  expect((await run(runListApps)).lines).toHaveLength(1);
  expect(await apps.askForChanges(id, [])).toEqual({ status: "declined" });
});

(process.platform === "win32" ? test.skip : test)(
  "names the folder that other accounts can change, and leaves it as it is",
  async () => {
    await openConnectedApps(folder).useLocalApp("claude-code");
    await chmod(folder, 0o777);
    expect(await set("claude-code", "write", { interactive: true })).toEqual(
      refused(
        `Unable to change access for \`claude-code\`: other accounts can change \`${formatDisplayPath(folder)}\`. Run \`chmod 700 ${formatShellPath(folder)}\` to limit it to your account, then try again.`,
      ),
    );
    expect((await stat(folder)).mode & 0o777).toBe(0o777);
  },
);

(process.platform === "win32" ? test.skip : test)(
  "says what to do when `chmod` can't make the folder or file safe",
  async () => {
    await openConnectedApps(folder).useLocalApp("claude-code");
    for (const [path, kind] of [
      [folder, "folder"],
      [join(folder, "connections.json"), "file"],
    ] as const) {
      await rename(path, `${path}-real`);
      await symlink(`${path}-real`, path);
      expect(await set("claude-code", "write", { interactive: true })).toEqual(
        refused(
          `Unable to change access for \`claude-code\`: \`${formatDisplayPath(path)}\` belongs to another account or is a symbolic link. Make your account its owner, then try again.\nIf it's a symbolic link, replace it with the ${kind} it points to.`,
        ),
      );
      await rm(path);
      await rename(`${path}-real`, path);
    }
  },
);
