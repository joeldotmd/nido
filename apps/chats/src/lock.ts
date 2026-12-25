import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  chatsServiceLockHolder,
  currentProcessIdentity,
  fileErrorCode,
  isProcessRunning,
  type ProcessIdentity,
} from "@nido/core";

/** Thrown when another Chats service holds the lock. */
export class ChatsServiceRunningError extends Error {
  constructor(readonly pid: number | null) {
    super(`Unable to start Chats: it's already running${pid === null ? "" : ` (pid ${pid})`}.`);
    this.name = "ChatsServiceRunningError";
  }
}

async function readHolder(path: string): Promise<{ text: string; holder: ProcessIdentity | null }> {
  const text = await readFile(path, "utf8").catch(() => "");
  // Not a lock this service wrote when it names no process: it is never written in place.
  return { text, holder: chatsServiceLockHolder(text) };
}

/** Removes the lock at `path` only while it still holds `text`, so it never removes another's. */
async function removeIfHeld(path: string, text: string): Promise<void> {
  if ((await readFile(path, "utf8").catch(() => null)) === text) await rm(path, { force: true });
}

/**
 * Only one Chats service can hold the lock per Home. Write the holder to a temporary file first,
 * then link it to `path`. The link fails if the lock exists, and readers always see the holder.
 * Take over a lock that names no process, or one that's gone. Return a function that releases the
 * lock.
 */
export async function takeChatsServiceLock(path: string): Promise<() => Promise<void>> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const self = `${JSON.stringify(await currentProcessIdentity())}\n`;
  const draft = join(dirname(path), `.lock-${randomUUID()}.tmp`);
  await writeFile(draft, self, { mode: 0o600, flag: "wx" });
  try {
    // Twice: once more after taking over a lock left by a process that's gone.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await link(draft, path);
        return () => removeIfHeld(path, self);
      } catch (error) {
        if (fileErrorCode(error) !== "EEXIST") throw error;
      }
      const { text, holder } = await readHolder(path);
      if (holder !== null && (await isProcessRunning(holder))) {
        throw new ChatsServiceRunningError(holder.pid);
      }
      // Another service may have taken it over meanwhile: remove only the lock that was read.
      await removeIfHeld(path, text);
    }
    throw new ChatsServiceRunningError(null);
  } finally {
    await rm(draft, { force: true });
  }
}
