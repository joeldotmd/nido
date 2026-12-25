import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { windowsProcessStartTime } from "./windows-processes.js";

const execFileAsync = promisify(execFile);

/**
 * Compare only values from the same computer to detect PID reuse. Linux reports ticks since boot,
 * Windows microseconds, and macOS whole seconds. Return null if unavailable.
 */
export async function processStartTime(
  pid: number,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  try {
    if (platform === "linux") {
      // The command name in parentheses can hold spaces, so count fields after its last ")".
      const stat = await readFile(`/proc/${pid}/stat`, "utf8");
      return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
    }
    if (platform === "win32") return await windowsProcessStartTime(pid);
    const { stdout } = await execFileAsync("ps", ["-o", "lstart=", "-p", String(pid)], {
      env: { ...process.env, LC_ALL: "C" },
    });
    const time = stdout.trim();
    return time === "" ? null : time;
  } catch {
    // `ps` exits with 1 when the process is gone, and Linux has no `/proc/<pid>` for it.
    return null;
  }
}
