import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { userSetsClaudeVariable } from "./claude-user-settings";

const name = "CLAUDE_CODE_EXAMPLE_SETTING";
const theirs = { env: { [name]: "0" } };
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((made) => rm(made, { recursive: true, force: true })));
});

async function folder() {
  const made = await mkdtemp(path.join(tmpdir(), "nido-claude-"));
  folders.push(made);
  return made;
}

async function settings(file: string, json: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, typeof json === "string" ? json : JSON.stringify(json));
}

test("lets Chats set a variable absent from the environment and settings files", async () => {
  const [home, chat] = [await folder(), await folder()];
  // Other variables, a broken file and a file that isn't settings set nothing.
  await settings(path.join(home, ".claude", "settings.json"), { env: { OTHER: "1" } });
  await settings(path.join(chat, ".claude", "settings.json"), "{ not json");
  await settings(path.join(chat, ".claude", "settings.local.json"), { env: "no" });
  expect(await userSetsClaudeVariable(name, chat, { OTHER: "1" }, home)).toBe(false);
});

test("respects an environment variable even when its value is empty", async () => {
  const [home, chat] = [await folder(), await folder()];
  for (const value of ["0", "1", ""]) {
    expect(await userSetsClaudeVariable(name, chat, { [name]: value }, home)).toBe(true);
  }
});

test("respects variables in the user settings and the chat folder's settings", async () => {
  const files = [
    (home: string) => path.join(home, ".claude", "settings.json"),
    (_home: string, chat: string) => path.join(chat, ".claude", "settings.json"),
    (_home: string, chat: string) => path.join(chat, ".claude", "settings.local.json"),
  ];
  for (const file of files) {
    const [home, chat] = [await folder(), await folder()];
    await settings(file(home, chat), theirs);
    expect(await userSetsClaudeVariable(name, chat, {}, home)).toBe(true);
    // Only the variable asked about counts.
    expect(await userSetsClaudeVariable("CLAUDE_CODE_OTHER", chat, {}, home)).toBe(false);
  }
});

test("reads user settings from CLAUDE_CONFIG_DIR when set", async () => {
  const [home, chat, config] = [await folder(), await folder(), await folder()];
  await settings(path.join(config, "settings.json"), theirs);
  expect(await userSetsClaudeVariable(name, chat, { CLAUDE_CONFIG_DIR: config }, home)).toBe(true);
  // Then `~/.claude` isn't Claude Code's, and its settings don't count.
  await settings(path.join(home, ".claude", "settings.json"), theirs);
  expect(await userSetsClaudeVariable(name, chat, { CLAUDE_CONFIG_DIR: chat }, home)).toBe(false);
});
