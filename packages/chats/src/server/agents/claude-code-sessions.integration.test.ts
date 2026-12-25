import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { claudeConfigFolder, findClaudeAgent } from "./claude-code-sessions";

const sessionId = "4f1c2d8e-0000-4000-8000-000000000001";

let configFolder: string;

beforeEach(async () => {
  configFolder = await mkdtemp(path.join(tmpdir(), "nido-claude-sessions-"));
  await mkdir(path.join(configFolder, "sessions"));
});

afterEach(async () => {
  await rm(configFolder, { recursive: true, force: true });
});

/** Writes a live-session file as Claude Code does, named after `pid` unless `name` says. */
function writeSession(pid: number, fields: Record<string, unknown>, name = `${pid}.json`) {
  return writeFile(
    path.join(configFolder, "sessions", name),
    JSON.stringify({
      pid,
      sessionId,
      cwd: "/code/answer",
      status: "busy",
      updatedAt: 1_765_000_000_000,
      procStart: "1",
      entrypoint: "sdk-ts",
      ...fields,
    }),
  );
}

/** The ID of a process that has ended. */
async function endedPid(): Promise<number> {
  const ended = Bun.spawn([process.execPath, "-e", ""]);
  await ended.exited;
  return ended.pid;
}

test("finds the adapter's agent that still runs the session", async () => {
  await writeSession(process.pid, {});
  expect(await findClaudeAgent(sessionId, configFolder)).toBe(process.pid);
});

test("skips a terminal, another session, an ended process and files that don't match", async () => {
  await writeSession(process.pid, { entrypoint: "cli" });
  await writeSession(process.ppid, { sessionId: "another" });
  const ended = await endedPid();
  await writeSession(ended, {});
  await writeSession(process.pid, {}, "1.json");
  await writeFile(path.join(configFolder, "sessions", "2.json"), "{");
  await writeFile(path.join(configFolder, "sessions", "notes.txt"), "");

  expect(await findClaudeAgent(sessionId, configFolder)).toBeNull();
});

test("finds nothing when Claude Code has no sessions folder", async () => {
  await rm(path.join(configFolder, "sessions"), { recursive: true });
  expect(await findClaudeAgent(sessionId, configFolder)).toBeNull();
});

test("the config folder is CLAUDE_CONFIG_DIR, else .claude in the home folder", () => {
  expect(claudeConfigFolder({ CLAUDE_CONFIG_DIR: "/config/claude" }, "/home/me")).toBe(
    "/config/claude",
  );
  expect(claudeConfigFolder({}, "/home/me")).toBe(path.join("/home/me", ".claude"));
});
