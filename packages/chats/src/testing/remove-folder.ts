import { rm } from "node:fs/promises";
import { errorCode } from "../server/process/stop";

/**
 * Windows can keep a folder locked briefly after a process exits.
 * Retry here because Bun 1.4.5 ignores `maxRetries` in `rm`.
 */
export async function removeFolder(folder: string): Promise<void> {
  const end = Date.now() + 10_000;
  for (let wait = 50; ; wait = Math.min(wait * 2, 1_000)) {
    try {
      return await rm(folder, { recursive: true, force: true });
    } catch (error) {
      const code = errorCode(error);
      if (!(code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY") || Date.now() > end)
        throw error;
      await Bun.sleep(wait);
    }
  }
}
