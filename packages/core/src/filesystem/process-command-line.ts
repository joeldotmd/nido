import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { windowsProcessCommandLine } from "./windows-processes.js";

const execFileAsync = promisify(execFile);

/**
 * Returns null if unavailable. Unix ps joins arguments without quotes, while Windows preserves the
 * original quoting.
 */
export async function processCommandLine(
  pid: number,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  try {
    const line = (
      platform === "win32"
        ? ((await windowsProcessCommandLine(pid)) ?? "")
        : (await execFileAsync("ps", ["-ww", "-o", "args=", "-p", String(pid)])).stdout
    ).trim();
    return line === "" ? null : line;
  } catch {
    // `ps` exits with 1 when the process is gone.
    return null;
  }
}
