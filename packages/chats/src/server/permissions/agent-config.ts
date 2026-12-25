// Files an agent, the editor or the shell reads its own settings, hooks or startup commands from.
// An edit to one can let later commands run without asking, so Chats never allows it by rule, even
// inside the chat's folder: it goes to the user, as Claude Code's protected paths do in its own
// `default` and `acceptEdits` modes.

/** Folders whose whole contents set up an agent, the editor, Git hooks or a build. */
const configFolders = new Set([
  ".claude",
  ".codex",
  ".vscode",
  ".idea",
  ".husky",
  ".devcontainer",
  ".cargo",
]);

/** Files that set up an agent's tools, Git, direnv or a shell. */
const configNames = new Set([
  ".mcp.json",
  ".gitconfig",
  ".envrc",
  ".bashrc",
  ".bash_profile",
  ".bash_login",
  ".bash_logout",
  ".profile",
  ".zshrc",
  ".zshenv",
  ".zprofile",
  ".zlogin",
  ".zlogout",
]);

/**
 * Whether `file` sets up an agent, the editor or the shell: anything in `.claude`, `.codex`,
 * `.vscode`, `.idea`, `.husky`, `.devcontainer` or `.cargo`, or `.mcp.json`, `.gitconfig`, `.envrc`
 * or a shell startup file. Names are compared in lowercase.
 */
export function isAgentConfigPath(file: string): boolean {
  const names = file.toLowerCase().split(/[\\/]/).filter(Boolean);
  const name = names.at(-1);
  if (name === undefined) return false;
  return configNames.has(name) || names.some((folder) => configFolders.has(folder));
}
