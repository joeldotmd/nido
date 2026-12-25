import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { isProcessAlive } from "@nido/core";
import { z } from "zod";

// Claude Code's live-session files. Each running `claude` keeps one, `<config folder>/sessions/
// <pid>.json`, with its process ID, its session ID and how it was started: `entrypoint` is `sdk-ts`
// for an adapter's agent, `cli` for a terminal. When an adapter dies mid-turn, its agent keeps
// working alone and finishes the turn, and only this file says so.

/** Claude Code's config folder: `CLAUDE_CONFIG_DIR`, else `~/.claude`. */
export function claudeConfigFolder(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  return env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
}

/** The part of a live-session file read here. Claude Code keeps more in it. */
const LiveSessionSchema = z.looseObject({
  pid: z.int().positive(),
  sessionId: z.string(),
  entrypoint: z.string(),
});

/**
 * The `entrypoint` of the agent an adapter starts. Claude Code writes `CLAUDE_CODE_ENTRYPOINT`, and
 * the adapter sets it only when it's unset, so Chats sets it itself (`claudeCodeCommand`).
 */
export const adapterEntrypoint = "sdk-ts";

/**
 * The process ID of an adapter's agent that still runs session `sessionId`, or null. A file that
 * can't be read, isn't JSON or doesn't match is skipped: Claude Code may be writing it.
 */
export async function findClaudeAgent(
  sessionId: string,
  configFolder: string = claudeConfigFolder(),
): Promise<number | null> {
  const folder = path.join(configFolder, "sessions");
  let names: string[];
  try {
    names = await readdir(folder);
  } catch {
    return null;
  }
  for (const name of names) {
    const pid = /^(\d+)\.json$/.exec(name)?.[1];
    if (!pid) continue;
    let session: z.infer<typeof LiveSessionSchema>;
    try {
      session = LiveSessionSchema.parse(
        JSON.parse(await readFile(path.join(folder, name), "utf8")),
      );
    } catch {
      continue;
    }
    if (
      session.pid === Number(pid) &&
      session.sessionId === sessionId &&
      session.entrypoint === adapterEntrypoint &&
      isProcessAlive(session.pid)
    ) {
      return session.pid;
    }
  }
  return null;
}
