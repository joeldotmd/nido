/**
 * Exclude Git's own folders, worktrees, `.nido/` and the Chats conversation folder at every depth.
 * Otherwise a chat at the Nest root would record its own transcript as a change, and rewinding
 * could overwrite the engine's rewrite with an older transcript.
 */
export const alwaysLeftOut = [
  ".git/",
  ".worktrees/",
  ".nido/",
  "**/sources/conversations/nido-chats/",
] as const;

/**
 * An ignore rule that matches exactly `path`, a folder-relative path with `/` (a folder ends with
 * `/`), and nothing else. Null for a name with a line break, which an ignore file can't hold.
 */
export function literalIgnoreRule(path: string): string | null {
  if (/[\r\n]/.test(path)) return null;
  // The leading `/` anchors the rule to the top, so a `#` or `!` that starts the name is plain text.
  const escaped = path.replace(/[\\*?[]/g, (char) => `\\${char}`);
  // Git trims spaces at the end of a rule unless each one is escaped.
  return `/${escaped.replace(/ +$/, (spaces) => "\\ ".repeat(spaces.length))}`;
}

/**
 * The checkpoint database's own exclude file: the rules above, then each path in `leftOut` (what
 * the folder's repository ignores, and the Chats state folder when the folder holds it). Git still
 * applies the folder's `.gitignore` files and the user's global excludes.
 */
export function excludeFileText(leftOut: readonly string[]): string {
  const rules = leftOut.flatMap((path) => literalIgnoreRule(path) ?? []);
  return [
    "# Written by Nido Chats before each checkpoint. Changes are lost.",
    ...alwaysLeftOut,
    ...rules,
    "",
  ].join("\n");
}
