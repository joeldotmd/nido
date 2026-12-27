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
    // Ask `ps` for UTC so a time zone change can't make a lock in use look stale.
    const time = await printedStartTime(pid, { TZ: "UTC" });
    return time === null ? null : `${time}${UTC_MARK}`;
  } catch {
    // `ps` exits with 1 when the process is gone, and Linux has no `/proc/<pid>` for it.
    return null;
  }
}

/** Older versions stored local times without a suffix. */
const UTC_MARK = " UTC";

/**
 * Read the start time in local time so an update preserves locks held by older versions
 * on macOS. If the UTC offset for that start time has changed, the stored time won't match.
 */
export async function olderStartTime(
  pid: number,
  stored: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  if (platform === "linux" || platform === "win32" || stored.endsWith(UTC_MARK)) return null;
  return printedStartTime(pid, {}).catch(() => null);
}

async function printedStartTime(pid: number, zone: { TZ?: string }): Promise<string | null> {
  const { stdout } = await execFileAsync("ps", ["-o", "lstart=", "-p", String(pid)], {
    env: { ...process.env, LC_ALL: "C", ...zone },
  });
  return stdout.trim() || null;
}
