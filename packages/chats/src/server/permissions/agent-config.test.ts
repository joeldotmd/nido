import { expect, test } from "bun:test";
import { isAgentConfigPath } from "./agent-config";

test("an agent's, the editor's and the shell's own settings count", () => {
  for (const file of [
    "/repo/.claude/settings.local.json",
    "/repo/.claude/settings.json",
    "/repo/.claude/hooks/run.sh",
    "/repo/.codex/config.toml",
    "/repo/.mcp.json",
    "/repo/.vscode/tasks.json",
    "/repo/.idea/workspace.xml",
    "/repo/.husky/pre-commit",
    "/repo/.devcontainer/devcontainer.json",
    "/repo/.cargo/config.toml",
    "/repo/.gitconfig",
    "/repo/.envrc",
    "/repo/.bashrc",
    "/repo/.zshrc",
    "/repo/.profile",
    "C:\\repo\\.Claude\\Settings.json",
  ]) {
    expect(isAgentConfigPath(file), file).toBe(true);
  }
});

test("ordinary files don't, nor names that only look alike", () => {
  for (const file of [
    "/repo/src/answer.ts",
    "/repo/claude/settings.json",
    "/repo/docs/.claude.md",
    "/repo/mcp.json",
    "/repo/src/bashrc.ts",
    "/repo/README.md",
  ]) {
    expect(isAgentConfigPath(file), file).toBe(false);
  }
});
