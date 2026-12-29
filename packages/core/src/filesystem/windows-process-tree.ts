import { spawn } from "node:child_process";

const TASKKILL_TIMEOUT_MS = 3_000;

type Taskkill = {
  once(event: "error" | "exit", listener: () => void): unknown;
  kill(signal: "SIGKILL"): unknown;
};

const spawnTaskkill = (pid: number): Taskkill =>
  spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });

/**
 * On Windows, asks `taskkill` to end process `pid` and all its descendants. Call this while
 * the root process is still running. Once it exits, Windows can't find the tree.
 * The promise resolves even if `taskkill` fails or takes longer than 3s, so callers need
 * their own fallback.
 */
export function endWindowsProcessTree(
  pid: number,
  { spawn: start = spawnTaskkill, timeoutMs = TASKKILL_TIMEOUT_MS } = {},
): Promise<void> {
  return new Promise((resolve) => {
    const taskkill = start(pid);
    const timer = setTimeout(() => {
      taskkill.kill("SIGKILL");
      resolve();
    }, timeoutMs);
    const finish = () => {
      clearTimeout(timer);
      resolve();
    };
    taskkill.once("error", finish);
    taskkill.once("exit", finish);
  });
}
