import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { promisify } from "node:util";

/**
 * The name of the system account that owns a file or folder, or null when the system can't tell. Node only
 * knows the number.
 */
export async function ownerName(path: string): Promise<string | null> {
  if (process.platform === "win32") return null;
  try {
    const { uid } = await lstat(path);
    const { stdout } = await promisify(execFile)("id", ["-nu", String(uid)], { timeout: 5000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}
