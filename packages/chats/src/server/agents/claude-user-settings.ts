import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { claudeConfigFolder } from "./claude-code-sessions";

/** The part of a Claude Code settings file read here. */
const SettingsEnvSchema = z.looseObject({ env: z.record(z.string(), z.unknown()).optional() });

/**
 * Whether the user set the Claude Code variable `name` themselves: in the environment Chats runs
 * in, or under `env` in their own Claude Code settings, for every folder or for the chat's folder
 * (`cwd`). Their value wins over one Chats would set. A missing or broken file sets nothing.
 */
export async function userSetsClaudeVariable(
  name: string,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): Promise<boolean> {
  if (env[name] !== undefined) return true;
  const files = [
    path.join(claudeConfigFolder(env, home), "settings.json"),
    path.join(cwd, ".claude", "settings.json"),
    path.join(cwd, ".claude", "settings.local.json"),
  ];
  const sets = await Promise.all(
    files.map(async (file) => {
      const text = await readFile(file, "utf8").catch(() => null);
      if (text === null) return false;
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return false;
      }
      const settings = SettingsEnvSchema.safeParse(json);
      return settings.success && settings.data.env?.[name] !== undefined;
    }),
  );
  return sets.includes(true);
}
