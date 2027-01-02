/** What an app is called on screen and what someone types for it in a terminal. */
export type AppName = { name: string; word: string };

const UNNAMED_APP: AppName = { name: "Unnamed app", word: "unnamed-app" };
const MAX_NAME_LENGTH = 64;

/** Names that apps send in place of the name people know. */
const KNOWN_APPS: ReadonlyMap<string, AppName> = new Map([
  ["claude-code", { name: "Claude Code", word: "claude-code" }],
  ["codex-mcp-client", { name: "Codex", word: "codex" }],
]);

/** The name is the app's own claim. Hidden characters could make it look like another app. */
export function appName(sentName: string): AppName {
  const known = KNOWN_APPS.get(sentName);
  if (known) return known;
  const visible = sentName
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu, "")
    .trim();
  const name = Array.from(visible).slice(0, MAX_NAME_LENGTH).join("").trim();
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) return UNNAMED_APP;
  const word = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return { name, word: word || UNNAMED_APP.word };
}

/** Numbers the word when another app already has it, so each word names one app. */
export function freeWord(word: string, taken: readonly string[]): string {
  let free = word;
  for (let number = 2; taken.includes(free); number += 1) free = `${word}-${number}`;
  return free;
}
