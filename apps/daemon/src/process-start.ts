import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { windowsProcessStartTime } from "@nido/core";

const execFileAsync = promisify(execFile);

/**
 * Seconds in `ps -o etime=`'s `[[dd-]hh:]mm:ss`, the time since a process started. Null for
 * anything else, such as the empty answer for a process that's gone.
 */
export function parseElapsedSeconds(text: string): number | null {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(text.trim());
  if (!match) return null;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds);
}

// Windows file times count 100ns steps from 1601-01-01 UTC.
const FILE_TIME_AT_UNIX_EPOCH = 116_444_736_000_000_000n;

/** A Windows file time, in milliseconds since the Unix epoch, rounded down. */
export function fileTimeToUnixMilliseconds(fileTime: string): number {
  return Number((BigInt(fileTime) - FILE_TIME_AT_UNIX_EPOCH) / 10_000n);
}

/**
 * When `pid` started, in milliseconds since the epoch, or null when the system can't say (the
 * process is gone, or the command failed). `ps` gives whole seconds, so on Linux and macOS the
 * answer is up to 1s after the real start, and never later than that. Windows gives the millisecond.
 */
export async function processStartedAt(
  pid: number,
  platform: NodeJS.Platform = process.platform,
): Promise<number | null> {
  const asked = Date.now();
  try {
    if (platform === "win32") {
      const fileTime = await windowsProcessStartTime(pid);
      return fileTime === null ? null : fileTimeToUnixMilliseconds(fileTime);
    }
    const { stdout } = await execFileAsync("ps", ["-o", "etime=", "-p", String(pid)]);
    const elapsed = parseElapsedSeconds(stdout);
    return elapsed === null ? null : asked - elapsed * 1000;
  } catch {
    // `ps` exits with 1 when the process is gone.
    return null;
  }
}

/**
 * Whether `pid` started at least 1s after `since`, so it can't be the process that wrote `since`:
 * that process exited, and another program got its process ID. Null when `pid`'s start or `since`
 * can't be read. The 1s covers `ps`'s whole seconds.
 */
export async function startedAfter(
  pid: number,
  since: string | undefined,
): Promise<boolean | null> {
  const written = since === undefined ? Number.NaN : Date.parse(since);
  if (Number.isNaN(written)) return null;
  const started = await processStartedAt(pid);
  return started === null ? null : started >= written + 1000;
}
