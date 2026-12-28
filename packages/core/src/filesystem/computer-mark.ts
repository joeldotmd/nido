import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readlink } from "node:fs/promises";
import { hostname } from "node:os";
import { promisify } from "node:util";
import { windowsProcessStartTime } from "./windows-processes.js";

const execFileAsync = promisify(execFile);

/** Windows gives its System process this ID at every start. */
const WINDOWS_SYSTEM_PID = 4;

let mark: Promise<string> | undefined;

/**
 * Group processes that can check each other's IDs across accounts. On Linux, include
 * the PID namespace so containers with separate process IDs ignore each other's tickets.
 */
export function computerMark(): Promise<string> {
  mark ??= readStartId(process.platform)
    .catch(() => null)
    .then((id) =>
      createHash("sha256")
        // The host name can change while the computer runs, so it's only used without a start ID.
        .update(`${process.platform}\0${id ?? `host ${hostname()}`}`)
        .digest("hex")
        .slice(0, 32),
    );
  return mark;
}

/** Identify the current boot when the platform provides a start ID. */
export async function readStartId(platform: NodeJS.Platform): Promise<string | null> {
  if (platform === "linux") {
    const boot = await readFile("/proc/sys/kernel/random/boot_id", "utf8");
    return `${boot.trim()} ${await readlink("/proc/self/ns/pid")}`;
  }
  if (platform === "win32") {
    const started = await windowsProcessStartTime(WINDOWS_SYSTEM_PID);
    return started === "0" ? null : started;
  }
  if (platform === "darwin") {
    const { stdout } = await execFileAsync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"]);
    return stdout.trim() || null;
  }
  return null;
}
