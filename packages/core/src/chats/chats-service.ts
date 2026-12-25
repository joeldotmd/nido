import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { fileErrorCode } from "../filesystem/file-errors.js";
import type { ProcessIdentity } from "../filesystem/process-liveness.js";

export type ChatsServicePlaces = {
  /** Names the process that runs the service, so only one runs per Home. */
  lock: string;
  health: string;
  /**
   * Windows uses a named pipe derived from the folder path because pipes can't live inside
   * folders.
   */
  socket: string;
  /**
   * The service's log: its stderr when the monitor starts it, so it outlives the monitor that
   * started it.
   */
  log: string;
};

/** Pass the service folder from `chatsStatePlaces`. */
export function chatsServicePlaces(
  serviceFolder: string,
  platform: NodeJS.Platform = process.platform,
): ChatsServicePlaces {
  const pipeKey = createHash("sha256")
    .update(platform === "win32" ? serviceFolder.toLowerCase() : serviceFolder)
    .digest("hex")
    .slice(0, 16);
  return {
    lock: join(serviceFolder, "lock.json"),
    health: join(serviceFolder, "health.json"),
    socket:
      platform === "win32"
        ? `\\\\.\\pipe\\nido-chats-${pipeKey}`
        : join(serviceFolder, "chats.sock"),
    log: join(serviceFolder, "service.log"),
  };
}

export const ChatsServiceHealthSchema = z.object({
  schema: z.literal("nido.chats-service-health.v1"),
  pid: z.number().int().positive(),
  /** When the service started listening. */
  startedAt: z.string(),
  /** The socket or named pipe it answers on. */
  socket: z.string(),
});

/** Written once the service listens, and removed when it stops. */
export type ChatsServiceHealth = z.infer<typeof ChatsServiceHealthSchema>;

/** Returns null for missing or invalid health files, including partial writes. */
export async function readChatsServiceHealth(path: string): Promise<ChatsServiceHealth | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return null;
    throw error;
  }
  try {
    return ChatsServiceHealthSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

const ChatsServiceLockSchema = z.object({
  pid: z.number().int().positive(),
  startedAt: z.string().nullable(),
});

/** Returns null if the text isn't a valid service lock. */
export function chatsServiceLockHolder(text: string): ProcessIdentity | null {
  try {
    const parsed = ChatsServiceLockSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The process the lock at `path` names, or null when there's no lock or it names none. */
export async function readChatsServiceLock(path: string): Promise<ProcessIdentity | null> {
  try {
    return chatsServiceLockHolder(await readFile(path, "utf8"));
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return null;
    throw error;
  }
}
