import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { errorCode } from "../../server/process/stop";

// The fake agent saves one JSON file per session in the `--sessions` folder so sessions
// survive restarts. After a restart, the agent restores the last message's model and uses
// defaults for the other settings. Tests read the files to check the working directory,
// messages, and keys and to count how often the agent resumed or closed each session.

const SavedSessionSchema = z.object({
  cwd: z.string(),
  /** The model in use when the last message arrived, or null before the first message. */
  model: z.string().nullable().default(null),
  /** Each user message the agent inserted, with the key it came with. */
  messages: z.array(
    z.object({ messageId: z.string(), key: z.string().nullable(), text: z.string() }),
  ),
  /** Each time the session was picked up again, and the settings sent with it. */
  pickups: z.array(
    z.object({
      method: z.enum(["session/resume", "session/load"]),
      configOptions: z.array(
        z.object({ configId: z.string(), value: z.union([z.string(), z.boolean()]) }),
      ),
      replayed: z.boolean(),
    }),
  ),
  /** How many times the client closed the session. */
  closes: z.number().int().default(0),
});
export type SavedSession = z.infer<typeof SavedSessionSchema>;

const file = (folder: string, sessionId: string) => path.join(folder, `${sessionId}.json`);

/** The saved session, or null when the folder has none by that ID. */
export function readSavedSession(folder: string, sessionId: string): SavedSession | null {
  let text: string;
  try {
    text = readFileSync(file(folder, sessionId), "utf8");
  } catch {
    return null;
  }
  return SavedSessionSchema.parse(JSON.parse(text));
}

/**
 * Called before the agent replies, so an immediate kill can't lose the session. The JSON goes to a
 * temporary file renamed over the saved one, so a test reading meanwhile sees the old session or
 * the new one, never a partly written file.
 */
export function writeSavedSession(folder: string, sessionId: string, session: SavedSession) {
  const temp = `${file(folder, sessionId)}.${crypto.randomUUID()}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(session));
    renameReplacing(temp, file(folder, sessionId));
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

// Windows refuses to replace a file while a reader has it open, and readers let go within
// milliseconds, so a refused rename is tried again after each of these waits.
const RENAME_RETRY_WAITS_MS = [10, 20, 40, 80, 160, 320, 640];

function renameReplacing(from: string, to: string) {
  for (const wait of [...RENAME_RETRY_WAITS_MS, undefined]) {
    try {
      return renameSync(from, to);
    } catch (error) {
      const code = errorCode(error);
      const inUse =
        process.platform === "win32" && (code === "EPERM" || code === "EBUSY" || code === "EACCES");
      if (!inUse || wait === undefined) throw error;
      Bun.sleepSync(wait);
    }
  }
}
